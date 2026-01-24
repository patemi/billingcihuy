<?php

namespace App\Http\Controllers;

use App\Jobs\BackupDatabaseJob;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

class DatabaseBackupController extends Controller
{
    private $backupPath;

    public function __construct()
    {
        $this->backupPath = storage_path('app/Laravel');

        if (!File::exists($this->backupPath)) {
            File::makeDirectory($this->backupPath, 0755, true);
        }
    }

    // Tampilkan halaman backup
    public function index()
    {
        $files = File::files($this->backupPath);
        
        // Filter file .zip dan .sql
        $files = array_filter($files, function($file) {
            $ext = pathinfo($file->getFilename(), PATHINFO_EXTENSION);
            return in_array($ext, ['zip', 'sql']);
        });
        
        // Sort by modification time (newest first)
        usort($files, function($a, $b) {
            return $b->getMTime() - $a->getMTime();
        });
        
        // Cek status backup yang sedang berjalan
        $backupStatus = $this->getActiveBackupStatus();
        
        // Cleanup old status files
        BackupDatabaseJob::cleanupStatusFiles();
        
        return view('content.apps.Backup.index', compact('files', 'backupStatus'));
    }

    // Buat backup baru - AJAX only
    public function backup(Request $request)
    {
        $type = $request->get('type', 'db');
        $timestamp = date('Y-m-d-H-i-s');
        
        // Untuk backup database saja, jalankan langsung (cepat)
        if ($type === 'db') {
            return $this->backupDatabaseDirect($timestamp);
        }
        
        // Untuk full backup, gunakan queue (background)
        return $this->backupFullQueue($timestamp);
    }

    /**
     * Backup database secara langsung (tanpa queue) - cepat
     */
    private function backupDatabaseDirect($timestamp)
    {
        set_time_limit(120); // 2 menit cukup untuk DB
        
        $sqlFileName = 'backup-db-' . $timestamp . '.sql';
        $sqlFilePath = $this->backupPath . '/' . $sqlFileName;

        $result = $this->runMysqldump($sqlFilePath);
        
        if ($result !== true) {
            return response()->json([
                'success' => false,
                'message' => $result
            ]);
        }

        $fileSize = $this->formatBytes(filesize($sqlFilePath));
        
        return response()->json([
            'success' => true,
            'message' => "Backup database berhasil: {$sqlFileName} ({$fileSize})",
            'completed' => true
        ]);
    }

    /**
     * Full backup langsung (tanpa queue) - dengan progress tracking
     */
    private function backupFullQueue($timestamp)
    {
        set_time_limit(600); // 10 menit max
        
        $backupId = Str::uuid()->toString();
        session(['active_backup_id' => $backupId]);

        // Set initial status
        $this->updateBackupStatus($backupId, 'processing', 'Memulai backup lengkap...', 5, 'database');

        $zipFileName = 'backup-full-' . $timestamp . '.zip';
        $zipFilePath = $this->backupPath . '/' . $zipFileName;
        $sqlFileName = 'database-' . $timestamp . '.sql';
        $sqlFilePath = $this->backupPath . '/' . $sqlFileName;

        try {
            // Step 1: Backup Database (5-30%)
            $this->updateBackupStatus($backupId, 'processing', 'Membackup database...', 10, 'database');
            $result = $this->runMysqldump($sqlFilePath);
            
            if ($result !== true) {
                $this->updateBackupStatus($backupId, 'failed', $result, 0, 'database');
                return response()->json(['success' => false, 'message' => $result]);
            }
            $this->updateBackupStatus($backupId, 'processing', 'Database berhasil dibackup', 30, 'database');

            // Step 2: Buat ZIP (30-40%)
            $this->updateBackupStatus($backupId, 'processing', 'Membuat file ZIP...', 35, 'zip');
            $zip = new \ZipArchive();
            if ($zip->open($zipFilePath, \ZipArchive::CREATE | \ZipArchive::OVERWRITE) !== true) {
                if (file_exists($sqlFilePath)) unlink($sqlFilePath);
                $this->updateBackupStatus($backupId, 'failed', 'Gagal membuat file ZIP', 0, 'zip');
                return response()->json(['success' => false, 'message' => 'Gagal membuat file ZIP']);
            }

            $zip->addFile($sqlFilePath, 'database/' . $sqlFileName);
            $this->updateBackupStatus($backupId, 'processing', 'Database ditambahkan ke ZIP', 40, 'zip');

            // Step 3: Tambahkan storage files (40-90%)
            $storagePublicPath = storage_path('app/public');
            if (File::isDirectory($storagePublicPath)) {
                $this->updateBackupStatus($backupId, 'processing', 'Menghitung file storage...', 45, 'storage');
                
                $files = new \RecursiveIteratorIterator(
                    new \RecursiveDirectoryIterator($storagePublicPath, \RecursiveDirectoryIterator::SKIP_DOTS),
                    \RecursiveIteratorIterator::LEAVES_ONLY
                );
                
                $fileList = iterator_to_array($files);
                $totalFiles = count($fileList);
                $processedFiles = 0;
                
                $this->updateBackupStatus($backupId, 'processing', "Ditemukan {$totalFiles} file", 50, 'storage');
                
                foreach ($fileList as $file) {
                    if (!$file->isDir()) {
                        $filePath = $file->getRealPath();
                        $relativePath = 'storage/' . substr($filePath, strlen($storagePublicPath) + 1);
                        $zip->addFile($filePath, $relativePath);
                        $processedFiles++;
                        
                        // Update setiap 20 file
                        if ($processedFiles % 20 === 0 || $processedFiles === $totalFiles) {
                            $progress = 50 + (($processedFiles / max($totalFiles, 1)) * 40);
                            $this->updateBackupStatus($backupId, 'processing', 
                                "Menambahkan file ({$processedFiles}/{$totalFiles})...", 
                                round($progress), 'storage');
                        }
                    }
                }
            }

            // Step 4: Finalisasi (90-100%)
            $this->updateBackupStatus($backupId, 'processing', 'Memfinalisasi backup...', 92, 'finalize');
            $zip->close();

            // Hapus SQL temp
            if (file_exists($sqlFilePath)) unlink($sqlFilePath);

            // Verifikasi
            if (!file_exists($zipFilePath) || filesize($zipFilePath) === 0) {
                $this->updateBackupStatus($backupId, 'failed', 'File backup kosong', 0, 'finalize');
                return response()->json(['success' => false, 'message' => 'File backup kosong']);
            }

            $fileSize = $this->formatBytes(filesize($zipFilePath));
            $this->updateBackupStatus($backupId, 'completed', 
                "Backup berhasil: {$zipFileName} ({$fileSize})", 100, 'done');

            return response()->json([
                'success' => true,
                'message' => "Backup lengkap berhasil: {$zipFileName} ({$fileSize})",
                'completed' => true,
                'queue' => false
            ]);

        } catch (\Exception $e) {
            if (file_exists($sqlFilePath)) unlink($sqlFilePath);
            if (file_exists($zipFilePath)) unlink($zipFilePath);
            
            $this->updateBackupStatus($backupId, 'failed', 'Error: ' . $e->getMessage(), 0, 'database');
            return response()->json(['success' => false, 'message' => 'Error: ' . $e->getMessage()]);
        }
    }

    /**
     * Update backup status ke file
     */
    private function updateBackupStatus($backupId, $status, $message, $progress = 0, $step = '')
    {
        $statusFile = storage_path('app/backup_status_' . $backupId . '.json');
        file_put_contents($statusFile, json_encode([
            'status' => $status,
            'message' => $message,
            'progress' => $progress,
            'step' => $step,
            'updated_at' => now()->toDateTimeString(),
        ]));
    }

    /**
     * Run mysqldump directly atau PHP-based backup
     */
    private function runMysqldump($filePath)
    {
        $dbHost = config('database.connections.mysql.host');
        $dbPort = config('database.connections.mysql.port', '3306');
        $dbName = config('database.connections.mysql.database');
        $dbUser = config('database.connections.mysql.username');
        $dbPass = config('database.connections.mysql.password');

        // Gunakan PHP-based backup (lebih reliable, tidak perlu mysqldump binary)
        return $this->backupDatabaseWithPHP($filePath, $dbHost, $dbPort, $dbName, $dbUser, $dbPass);
    }

    /**
     * Backup database menggunakan PHP PDO (tanpa mysqldump)
     */
    private function backupDatabaseWithPHP($filePath, $host, $port, $database, $user, $pass)
    {
        try {
            $pdo = new \PDO(
                "mysql:host={$host};port={$port};dbname={$database};charset=utf8mb4",
                $user,
                $pass,
                [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION]
            );

            $output = "";
            $output .= "-- Database Backup\n";
            $output .= "-- Generated: " . date('Y-m-d H:i:s') . "\n";
            $output .= "-- Host: {$host}\n";
            $output .= "-- Database: {$database}\n\n";
            $output .= "SET FOREIGN_KEY_CHECKS=0;\n";
            $output .= "SET SQL_MODE = \"NO_AUTO_VALUE_ON_ZERO\";\n";
            $output .= "SET time_zone = \"+00:00\";\n\n";

            // Get all tables
            $tables = $pdo->query("SHOW TABLES")->fetchAll(\PDO::FETCH_COLUMN);

            foreach ($tables as $table) {
                // Get create table statement
                $createTable = $pdo->query("SHOW CREATE TABLE `{$table}`")->fetch(\PDO::FETCH_ASSOC);
                $output .= "\n-- Table structure for `{$table}`\n";
                $output .= "DROP TABLE IF EXISTS `{$table}`;\n";
                $output .= $createTable['Create Table'] . ";\n\n";

                // Get table data
                $rows = $pdo->query("SELECT * FROM `{$table}`")->fetchAll(\PDO::FETCH_ASSOC);
                
                if (count($rows) > 0) {
                    $output .= "-- Data for `{$table}`\n";
                    
                    foreach ($rows as $row) {
                        $values = array_map(function($value) use ($pdo) {
                            if ($value === null) return 'NULL';
                            return $pdo->quote($value);
                        }, $row);
                        
                        $output .= "INSERT INTO `{$table}` VALUES (" . implode(', ', $values) . ");\n";
                    }
                    $output .= "\n";
                }
            }

            $output .= "SET FOREIGN_KEY_CHECKS=1;\n";

            // Write to file
            file_put_contents($filePath, $output);

            if (!file_exists($filePath) || filesize($filePath) === 0) {
                return 'Database backup gagal: File kosong.';
            }

            return true;

        } catch (\PDOException $e) {
            return 'Database backup gagal: ' . $e->getMessage();
        } catch (\Exception $e) {
            return 'Database backup gagal: ' . $e->getMessage();
        }
    }

    // API endpoint untuk cek status backup
    public function checkStatus(Request $request)
    {
        $backupId = $request->get('id') ?? session('active_backup_id');
        
        if (!$backupId) {
            return response()->json(['status' => 'idle', 'message' => null, 'completed' => false]);
        }

        $status = BackupDatabaseJob::getStatus($backupId);

        if (!$status) {
            return response()->json(['status' => 'idle', 'message' => null, 'completed' => false]);
        }

        // Add completed flag for easier frontend handling
        $status['completed'] = ($status['status'] === 'completed');

        // Cleanup jika sudah selesai
        if (in_array($status['status'], ['completed', 'failed'])) {
            session()->forget('active_backup_id');
            $statusFile = storage_path('app/backup_status_' . $backupId . '.json');
            if (file_exists($statusFile)) unlink($statusFile);
        }

        return response()->json($status);
    }

    // Hapus backup
    public function delete($filename)
    {
        $filePath = $this->backupPath . '/' . $filename;

        if (File::exists($filePath)) {
            File::delete($filePath);
            return back()->with('success', 'Backup berhasil dihapus.');
        }

        return back()->with('error', 'File backup tidak ditemukan.');
    }

    // Download backup
    public function download($filename)
    {
        $path = storage_path('app/Laravel/' . $filename);

        if (!is_file($path)) {
            abort(404);
        }

        while (ob_get_level()) {
            ob_end_clean();
        }

        $ext = pathinfo($filename, PATHINFO_EXTENSION);
        $contentType = $ext === 'zip' ? 'application/zip' : 'application/sql';

        return response()->download($path, $filename, [
            'Content-Type' => $contentType,
            'Content-Length' => filesize($path),
        ]);
    }

    private function getActiveBackupStatus()
    {
        $backupId = session('active_backup_id');
        if (!$backupId) return null;

        $status = BackupDatabaseJob::getStatus($backupId);
        if (!$status) {
            session()->forget('active_backup_id');
            return null;
        }

        if (in_array($status['status'], ['completed', 'failed'])) {
            session()->forget('active_backup_id');
        }

        return $status;
    }

    private function formatBytes($bytes, $precision = 2)
    {
        $units = ['B', 'KB', 'MB', 'GB'];
        $bytes = max($bytes, 0);
        $pow = floor(($bytes ? log($bytes) : 0) / log(1024));
        $pow = min($pow, count($units) - 1);
        return round($bytes / pow(1024, $pow), $precision) . ' ' . $units[$pow];
    }
}