# Dokumentasi Update Sistem Chat

**Tanggal:** 22 Januari 2026  
**Versi:** 2.0  
**Author:** Development Team

---

## 📋 Ringkasan Perubahan

Update ini mencakup perbaikan komprehensif pada sistem chat yang terdiri dari:
1. **CS Chat** - Chat antara Customer Service dengan Pelanggan
2. **Admin Billing Chat** - Chat antara Admin Billing dengan Pelanggan (khusus pembayaran)

### Fitur yang Ditambahkan/Diperbaiki:
- ✅ Hapus notifikasi visual (untuk mengurangi delay)
- ✅ Tambah notifikasi suara untuk pesan masuk
- ✅ Badge merah untuk pesan yang belum dibaca
- ✅ Realtime messaging dengan WebSocket (Laravel Reverb)
- ✅ Multi-admin support (semua CS/Admin bisa melihat pesan dari customer)
- ✅ Pemisahan yang jelas antara CS Chat dan Admin Billing Chat

---

## 📁 File yang Diubah

### 1. Backend (PHP/Laravel)

#### `app/Events/MessageSent.php`
**Fungsi:** Event broadcasting untuk pesan chat

**Perubahan:**
```php
public function broadcastOn(): array
{
    $channels = [
        new PrivateChannel('chat.' . $this->message->receiver_id),
    ];

    $chatType = $this->message->chat_type ?? 'cs';
    $senderId = $this->message->sender_id;

    // For CS chats: Always broadcast to ALL CS/admins
    if ($chatType === 'cs') {
        $csAdminIds = \App\Models\User::whereIn('role', ['administrator', 'admin', 'customer_service'])
            ->pluck('id')
            ->toArray();

        foreach ($csAdminIds as $adminId) {
            if ((string)$adminId !== (string)$this->message->receiver_id && 
                (string)$adminId !== (string)$senderId) {
                $channels[] = new PrivateChannel('chat.' . $adminId);
            }
        }
    }
    // For admin-type (billing) chats: Always broadcast to ALL billing admins
    elseif ($chatType === 'admin') {
        $adminIds = \App\Models\User::whereIn('role', ['administrator', 'admin'])
            ->pluck('id')
            ->toArray();

        foreach ($adminIds as $adminId) {
            if ((string)$adminId !== (string)$this->message->receiver_id &&
                (string)$adminId !== (string)$senderId) {
                $channels[] = new PrivateChannel('chat.' . $adminId);
            }
        }
    }

    return $channels;
}
```

**Penjelasan:**
- Pesan CS (`chat_type='cs'`) di-broadcast ke SEMUA user dengan role `administrator`, `admin`, `customer_service`
- Pesan Billing (`chat_type='admin'`) di-broadcast ke SEMUA user dengan role `administrator`, `admin`
- Tidak mengirim ke sender sendiri untuk menghindari duplikasi

---

#### `app/Http/Controllers/ChatController.php`

##### Method: `send()` (Line ~300)
**Fungsi:** Mengirim pesan CS Chat

**Perubahan Penting:**
```php
$message = Message::create([
    'sender_id' => $user->id,
    'receiver_id' => $receiverId,
    'chat_type' => 'cs', // KEY: Membedakan dari admin billing chat
    'message' => $request->message ?? '',
    // ... other fields
]);
```

---

##### Method: `getUnreadCount()` (Line ~140-180)
**Fungsi:** Mengambil jumlah pesan belum dibaca untuk CS Chat

**Perubahan:**
```php
if ($isAdmin) {
    // Get ALL CS/admin IDs for multi-admin support
    $adminIds = User::whereIn('role', ['administrator', 'admin', 'customer_service'])
        ->pluck('id')
        ->toArray();

    // Get unread messages sent TO any CS/admin
    $unreadCounts = Message::where('chat_type', 'cs')
        ->whereIn('receiver_id', $adminIds)
        ->where('is_read', false)
        ->selectRaw('sender_id, COUNT(*) as count')
        ->groupBy('sender_id')
        ->get()
        ->pluck('count', 'sender_id');

    return response()->json($unreadCounts);
}
```

**Penjelasan:**
- Mengambil pesan dari SEMUA admin/CS, bukan hanya admin yang login
- Mendukung skenario multi-admin

---

##### Method: `getMessages()` (Line ~400-450)
**Fungsi:** Mengambil riwayat pesan CS Chat

**Perubahan:**
```php
if ($isAdmin) {
    $adminIds = User::whereIn('role', ['administrator', 'admin', 'customer_service'])
        ->pluck('id')
        ->toArray();

    $messages = Message::where('chat_type', 'cs')
        ->where(function ($query) use ($userId, $adminIds) {
            $query->where(function ($q) use ($userId, $adminIds) {
                $q->where('sender_id', $userId)
                    ->whereIn('receiver_id', $adminIds);
            })->orWhere(function ($q) use ($userId, $adminIds) {
                $q->whereIn('sender_id', $adminIds)
                    ->where('receiver_id', $userId);
            });
        })
        ->orderBy('created_at', 'asc')
        ->get();
}
```

---

##### Method: `markRead()` (Line ~500-550)
**Fungsi:** Menandai pesan sebagai sudah dibaca

**Perubahan:**
```php
if ($isAdmin) {
    $adminIds = User::whereIn('role', ['administrator', 'admin', 'customer_service'])
        ->pluck('id')
        ->toArray();

    // Mark ALL messages from this customer to ANY admin as read
    $messages = Message::where('chat_type', 'cs')
        ->where('sender_id', $userId)
        ->whereIn('receiver_id', $adminIds)
        ->where('is_read', false)
        ->get();
    
    // ... update is_read = true
}
```

---

##### Method: `sendAdminChat()` (Line ~700-750)
**Fungsi:** Mengirim pesan Admin Billing Chat

**Perubahan:**
```php
$message = Message::create([
    'sender_id' => $user->id,
    'receiver_id' => $receiverId,
    'chat_type' => 'admin', // KEY: Membedakan dari CS chat
    'message' => $request->message ?? '',
    // ... other fields
]);
```

---

##### Method: `getAdminChatUnreadCount()` (Line ~853-890)
**Fungsi:** Mengambil jumlah pesan belum dibaca untuk Admin Billing Chat

**Perubahan:**
```php
if (in_array($user->role ?? '', ['administrator', 'admin'])) {
    // Get ALL admin IDs for multi-admin support
    $adminIds = User::whereIn('role', ['administrator', 'admin'])
        ->pluck('id')
        ->toArray();

    // Get unread messages sent TO any admin (billing messages from customers)
    $unreadCounts = Message::where('chat_type', 'admin')
        ->whereIn('receiver_id', $adminIds)
        ->where('is_read', false)
        ->selectRaw('sender_id, COUNT(*) as count')
        ->groupBy('sender_id')
        ->get()
        ->pluck('count', 'sender_id');

    return response()->json($unreadCounts);
}
```

---

##### Method: `markReadAdminChat()` (Line ~786-850)
**Fungsi:** Menandai pesan billing sebagai sudah dibaca

**Perubahan:**
```php
if ($isAdmin) {
    // Get ALL admin IDs for multi-admin support
    $adminIds = User::whereIn('role', ['administrator', 'admin'])
        ->pluck('id')
        ->toArray();

    // Mark ALL messages from this customer to ANY admin as read
    $messages = Message::where('chat_type', 'admin')
        ->where('sender_id', $userId)
        ->whereIn('receiver_id', $adminIds)
        ->where('is_read', false)
        ->get();
    
    // ... update is_read = true
}
```

---

### 2. Frontend (JavaScript)

#### `resources/js/chat.js`
**Fungsi:** Handler untuk CS Chat di frontend

**Perubahan Utama:**

##### Sound System (Line 22-47)
```javascript
// Sound system for CS chat
let audioUnlocked = false;
let preloadedAudio = null;

function initSound() {
    preloadedAudio = new Audio('/sounds/42289.mp3');
    preloadedAudio.volume = 0.5;
    preloadedAudio.load();
    
    const unlockAudioContext = () => {
        if (audioUnlocked) return;
        preloadedAudio.play()
            .then(() => {
                preloadedAudio.pause();
                preloadedAudio.currentTime = 0;
                audioUnlocked = true;
            })
            .catch(() => {});
    };
    
    const events = ['click', 'touchstart', 'keydown', 'scroll', 'mousemove'];
    events.forEach(eventType => {
        document.addEventListener(eventType, unlockAudioContext, { once: true, passive: true });
    });
}

function playNotificationSound() {
    if (!audioUnlocked) return;
    try {
        if (preloadedAudio) {
            preloadedAudio.currentTime = 0;
            preloadedAudio.play().catch(() => {});
        }
    } catch (error) {}
}
```

##### WebSocket Message Handler (Line 546-590)
```javascript
function processIncomingMessage(e) {
    // Only process CS chat messages (ignore admin/billing chat)
    const chatType = e.chat_type || 'cs';
    if (chatType !== 'cs') {
        return; // Ignore non-CS messages
    }

    const currentUserId = String(userId);
    const eventSenderId = String(e.sender_id);

    if (eventSenderId === currentUserId) return;

    if (isAdmin) {
        moveUserToTop(e.sender_id);
        playNotificationSound(); // Always play sound

        if (!window.selectedUserId || selectedUserId !== eventSenderId) {
            updateUnreadBadge(e.sender_id); // Update badge if not viewing
        } else {
            appendMessage(e, false);
            scrollToBottom();
            axios.post(`/chat/mark-read/${e.sender_id}`);
        }
    } else {
        appendMessage(e, false);
        scrollToBottom();
        playNotificationSound();
        axios.post(`/chat/mark-read/${e.sender_id}`);
    }
}
```

---

#### `resources/js/admin-chat.js`
**Fungsi:** Handler untuk Admin Billing Chat di frontend

**Perubahan Utama:**

##### Sound System (Line 22-62)
```javascript
// Sound system for admin chat
let audioUnlocked = false;
let preloadedAudio = null;

function initSound() {
    preloadedAudio = new Audio('/sounds/42289.mp3');
    preloadedAudio.volume = 0.5;
    preloadedAudio.load();
    // ... same as chat.js
}

function playNotificationSound() {
    if (!audioUnlocked) return;
    try {
        if (preloadedAudio) {
            preloadedAudio.currentTime = 0;
            preloadedAudio.play().catch(() => {});
        }
    } catch (error) {}
}
```

##### API Base URL (Line 139)
```javascript
// API Base URLs - KEY DIFFERENCE: Uses /admin-chat/ instead of /chat/
const API_BASE = '/admin-chat';
```

##### WebSocket Message Handler (Line 480-520)
```javascript
function processIncomingMessage(e) {
    // Only process admin/billing chat messages (strict filter)
    const chatType = e.chat_type || 'cs';
    if (chatType !== 'admin') {
        return; // Ignore non-admin messages (including CS chat)
    }

    const currentUserId = String(userId);
    const eventSenderId = String(e.sender_id);

    if (eventSenderId === currentUserId) return;

    if (isAdmin) {
        moveUserToTop(e.sender_id);
        playNotificationSound();

        if (!window.selectedUserId || selectedUserId !== eventSenderId) {
            updateUnreadBadge(e.sender_id);
        } else {
            appendMessage(e, false);
            scrollToBottom();
            axios.post(`${API_BASE}/mark-read/${e.sender_id}`);
        }
    } else {
        appendMessage(e, false);
        scrollToBottom();
        playNotificationSound();
        axios.post(`${API_BASE}/mark-read/${e.sender_id}`);
    }
}
```

---

### 3. Views (Blade Templates)

#### `resources/views/content/apps/chat/admin/chat.blade.php`
**Fungsi:** Halaman CS Chat untuk Admin

**Elemen Penting:**
```html
<!-- Badge untuk unread messages -->
<span class="unread-badge" id="unread-{{ $user['id'] }}" style="display: none;">0</span>
```

**CSS Badge:**
```css
.unread-badge {
    background: #ef4444;
    color: #ffffff;
    font-size: 11px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 10px;
    min-width: 20px;
    text-align: center;
}
```

---

#### `resources/views/content/apps/chat/admin-billing/chat.blade.php`
**Fungsi:** Halaman Admin Billing Chat

**Elemen Penting:**
```html
<!-- Badge untuk unread messages -->
<span class="unread-badge" id="unread-{{ $user['id'] }}" style="display: none;">0</span>
```

---

### 4. Assets

#### `public/sounds/42289.mp3`
**Fungsi:** File suara notifikasi untuk pesan masuk

---

## 🔧 Konfigurasi

### Database Schema
Tabel `messages` memerlukan kolom `chat_type`:

```sql
ALTER TABLE messages ADD COLUMN chat_type VARCHAR(20) DEFAULT 'cs';
```

**Nilai:**
- `cs` - Pesan CS Chat
- `admin` - Pesan Admin Billing Chat

---

### Routes (`routes/web.php`)

#### CS Chat Routes (Line ~330-340)
```php
Route::middleware('auth:web,customer')->prefix('chat')->group(function () {
    Route::get('/messages/{userId?}', [ChatController::class, 'getMessages']);
    Route::post('/send', [ChatController::class, 'send']);
    Route::post('/mark-read/{userId}', [ChatController::class, 'markRead']);
    Route::get('/unread-count', [ChatController::class, 'getUnreadCount']);
});
```

#### Admin Billing Chat Routes (Line ~343-348)
```php
Route::middleware('auth:web,customer')->prefix('admin-chat')->group(function () {
    Route::get('/messages/{userId?}', [ChatController::class, 'getAdminChatMessages']);
    Route::post('/send', [ChatController::class, 'sendAdminChat']);
    Route::post('/mark-read/{userId}', [ChatController::class, 'markReadAdminChat']);
    Route::get('/unread-count', [ChatController::class, 'getAdminChatUnreadCount']);
    Route::get('/users', [ChatController::class, 'getAdminChatUserList']);
});
```

---

## 🎯 Arsitektur Sistem

```
┌─────────────────────────────────────────────────────────────────┐
│                         CUSTOMER                                │
│  ┌─────────────────┐          ┌─────────────────┐              │
│  │   CS Chat       │          │  Billing Chat   │              │
│  │ (chat_type=cs)  │          │(chat_type=admin)│              │
│  └────────┬────────┘          └────────┬────────┘              │
└───────────┼────────────────────────────┼────────────────────────┘
            │                            │
            ▼                            ▼
┌───────────────────────────────────────────────────────────────┐
│                    Laravel Reverb (WebSocket)                  │
│              Private Channel: chat.{user_id}                   │
└───────────────────────────────────────────────────────────────┘
            │                            │
            ▼                            ▼
┌─────────────────────┐      ┌─────────────────────┐
│    CS ADMIN PANEL   │      │  BILLING ADMIN PANEL│
│  Roles: admin,      │      │  Roles: admin,      │
│  administrator,     │      │  administrator      │
│  customer_service   │      │                     │
│                     │      │                     │
│  File: chat.js      │      │  File: admin-chat.js│
│  Endpoint: /chat/   │      │  Endpoint: /admin-  │
│                     │      │            chat/    │
└─────────────────────┘      └─────────────────────┘
```

---

## 📝 Catatan Penting

1. **Multi-Admin Support**: Semua admin/CS dapat melihat pesan dari customer yang sama
2. **Isolasi Chat Type**: Pesan CS tidak akan muncul di panel Billing dan sebaliknya
3. **Sound Notification**: Memerlukan interaksi user pertama kali untuk unlock audio context (browser policy)
4. **Badge Update**: Badge merah otomatis hilang setelah chat dibuka (mark as read)
5. **Realtime**: Menggunakan Laravel Reverb untuk WebSocket broadcasting

---

## 🚀 Cara Deploy

1. Clear semua cache:
```bash
php artisan cache:clear
php artisan config:clear
php artisan view:clear
php artisan queue:restart
```

2. Rebuild assets:
```bash
npm run build
```

3. Pastikan queue worker berjalan:
```bash
php artisan queue:work
```

4. Pastikan Reverb WebSocket server berjalan:
```bash
php artisan reverb:start
```

---

## 🐛 Troubleshooting

### Pesan tidak realtime
- Pastikan Reverb server berjalan
- Cek console browser untuk error WebSocket
- Pastikan `BROADCAST_DRIVER=reverb` di `.env`

### Suara tidak bunyi
- User harus berinteraksi dengan halaman terlebih dahulu (klik, scroll, dll)
- Cek file `/sounds/42289.mp3` ada dan bisa diakses

### Badge tidak muncul
- Cek endpoint `/chat/unread-count` atau `/admin-chat/unread-count`
- Pastikan `chat_type` tersimpan dengan benar di database

### Pesan muncul di panel yang salah
- Pastikan `chat_type` = 'cs' untuk CS chat
- Pastikan `chat_type` = 'admin' untuk billing chat

---

## 📞 Kontak

Untuk pertanyaan atau issue, hubungi tim development.
