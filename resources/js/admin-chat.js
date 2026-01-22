// Admin Chat functionality - Uses /admin-chat/ endpoints for billing chat
// This is separate from CS chat (/chat/ endpoints)

document.addEventListener('DOMContentLoaded', function () {
    // Wait for axios to be available
    if (typeof window.axios === 'undefined') {
        setTimeout(() => {
            window.location.reload();
        }, 500);
        return;
    }

    const chatMessages = document.getElementById('chatMessages');
    const chatForm = document.getElementById('chatForm');
    const messageInput = document.getElementById('messageInput');
    const sendButton = document.getElementById('sendButton');
    const mediaInput = document.getElementById('mediaInput');
    const attachButton = document.getElementById('attachButton');
    const mediaPreview = document.getElementById('mediaPreview');

    let selectedMediaFile = null;
    
    // Sound system for admin chat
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
            } else {
                const audio = new Audio('/sounds/42289.mp3');
                audio.volume = 0.5;
                audio.play().catch(() => {});
            }
        } catch (error) {}
    }
    
    // Initialize sound system
    initSound();

    if (!chatMessages || !chatForm) {
        return;
    }

    // Setup attach button click
    if (attachButton && mediaInput) {
        attachButton.addEventListener('click', function (e) {
            e.preventDefault();
            mediaInput.click();
        });

        mediaInput.addEventListener('change', function (e) {
            const file = e.target.files[0];
            if (file) {
                selectedMediaFile = file;
                showMediaPreview(file);
            }
        });
    }

    // Show media preview
    function showMediaPreview(file) {
        if (!mediaPreview) return;

        const isImage = file.type.startsWith('image/');
        const isVideo = file.type.startsWith('video/');

        let previewHTML = '';

        if (isImage) {
            const url = URL.createObjectURL(file);
            previewHTML = `
                <div class="media-preview-container">
                    <img src="${url}" alt="Preview" style="max-height: 100px; border-radius: 8px;">
                    <button type="button" class="remove-media-btn" onclick="window.clearMediaPreview()">
                        <i class="fas fa-times"></i>
                    </button>
                    <span class="media-filename">${file.name}</span>
                </div>
            `;
        } else if (isVideo) {
            previewHTML = `
                <div class="media-preview-container">
                    <i class="fas fa-video" style="font-size: 24px; color: #10b981;"></i>
                    <button type="button" class="remove-media-btn" onclick="window.clearMediaPreview()">
                        <i class="fas fa-times"></i>
                    </button>
                    <span class="media-filename">${file.name}</span>
                </div>
            `;
        }

        mediaPreview.innerHTML = previewHTML;
        mediaPreview.style.display = 'block';
    }

    // Clear media preview
    window.clearMediaPreview = function () {
        selectedMediaFile = null;
        if (mediaInput) mediaInput.value = '';
        if (mediaPreview) {
            mediaPreview.innerHTML = '';
            mediaPreview.style.display = 'none';
        }
    };

    const isAdmin = window.isAdmin || false;
    const userId = window.userId;

    // API Base URLs - KEY DIFFERENCE: Uses /admin-chat/ instead of /chat/
    const API_BASE = '/admin-chat';

    // Load unread counts for admin on page load
    function loadUnreadCounts() {
        if (!isAdmin) return;

        axios.get(`${API_BASE}/unread-count`)
            .then(response => {
                const unreadCounts = response.data;
                Object.keys(unreadCounts).forEach(senderId => {
                    const count = unreadCounts[senderId];
                    const badge = document.getElementById(`unread-${senderId}`);
                    if (badge && count > 0) {
                        badge.textContent = count;
                        badge.style.display = 'inline-block';
                    }
                });
            })
            .catch(error => { });
    }

    // Function to get initials from name
    function getInitials(name) {
        return name.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2);
    }

    // WhatsApp-style date formatting
    let lastDisplayedDate = null;

    function formatWhatsAppDate(dateString) {
        const date = new Date(dateString);
        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);

        const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

        const diffTime = todayOnly - dateOnly;
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 0) {
            return 'Hari ini';
        } else if (diffDays === 1) {
            return 'Kemarin';
        } else if (diffDays < 7) {
            const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
            return dayNames[date.getDay()];
        } else {
            return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'numeric', year: 'numeric' });
        }
    }

    function getDateKey(dateString) {
        const date = new Date(dateString);
        return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    }

    function shouldShowDateDivider(messageDate) {
        const dateKey = getDateKey(messageDate);
        if (lastDisplayedDate !== dateKey) {
            lastDisplayedDate = dateKey;
            return true;
        }
        return false;
    }

    function createDateDivider(dateString) {
        const divider = document.createElement('div');
        divider.className = 'date-divider';
        divider.innerHTML = `<span class="date-text">${formatWhatsAppDate(dateString)}</span>`;
        return divider;
    }

    function formatWhatsAppTime(dateString) {
        const date = new Date(dateString);
        return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    }

    // Load messages - Uses /admin-chat/messages endpoint
    function loadMessages(targetUserId = null) {
        const url = isAdmin && targetUserId
            ? `${API_BASE}/messages/${targetUserId}`
            : `${API_BASE}/messages`;

        axios.get(url)
            .then(response => {
                displayMessages(response.data);
                scrollToBottom();

                // For customers, mark admin messages as read
                if (!isAdmin) {
                    const unreadAdminMessages = response.data.filter(m =>
                        String(m.sender_id) !== String(userId) && !m.is_read
                    );

                    if (unreadAdminMessages.length > 0) {
                        const adminId = unreadAdminMessages[0].sender_id;
                        axios.post(`${API_BASE}/mark-read/${adminId}`)
                            .catch(err => { });
                    }
                }
            })
            .catch(error => { });
    }

    // Display messages
    function displayMessages(messages) {
        chatMessages.innerHTML = '';
        lastDisplayedDate = null;

        if (messages.length === 0) {
            chatMessages.innerHTML = `
                <div class="no-chat-selected">
                    <i class="fas fa-inbox no-chat-icon" style="font-size: 48px; color: #10b981; margin-bottom: 16px;"></i>
                    <div class="no-chat-text" style="color: #10b981;">Belum ada pesan pembayaran</div>
                    <div class="no-chat-subtext">Mulai percakapan dengan mengirim pesan tentang pembayaran</div>
                </div>
            `;
            return;
        }

        messages.forEach(message => {
            appendMessage(message, false, true);
        });
    }

    // Append single message
    function appendMessage(message, isPending = false, isLoading = false) {
        if (message.id && chatMessages.querySelector(`[data-message-id="${message.id}"]`)) {
            return;
        }

        if (message.created_at && shouldShowDateDivider(message.created_at)) {
            chatMessages.appendChild(createDateDivider(message.created_at));
        }

        const messageDiv = document.createElement('div');
        const currentUserId = String(userId);
        const messageSenderId = String(message.sender_id);
        const isSent = messageSenderId === currentUserId;

        messageDiv.className = `message ${isSent ? 'sent' : 'received'}`;
        if (message.id) messageDiv.dataset.messageId = message.id;

        const time = formatWhatsAppTime(message.created_at);
        const senderName = message.sender ? message.sender.name : 'Unknown';
        const initials = getInitials(senderName);

        let statusIcon = '';
        if (isSent) {
            if (isPending) {
                statusIcon = '<i class="fas fa-clock message-status"></i>';
            } else if (message.is_read) {
                statusIcon = '<i class="fas fa-check-double message-status read"></i>';
            } else {
                statusIcon = '<i class="fas fa-check message-status"></i>';
            }
        }

        let mediaContent = '';
        if (message.media_url && message.media_type) {
            if (message.media_type === 'image') {
                mediaContent = `
                    <div class="message-media">
                        <img src="${message.media_url}" alt="Image" onclick="window.open('${message.media_url}', '_blank')" style="max-width: 250px; max-height: 200px; border-radius: 8px; cursor: pointer; margin-bottom: 6px;">
                    </div>
                `;
            } else if (message.media_type === 'video') {
                mediaContent = `
                    <div class="message-media">
                        <video controls style="max-width: 250px; max-height: 200px; border-radius: 8px; margin-bottom: 6px;">
                            <source src="${message.media_url}" type="video/mp4">
                        </video>
                    </div>
                `;
            }
        }

        let textContent = '';
        if (message.message && message.message.trim() !== '') {
            textContent = `<div class="message-text">${escapeHtml(message.message)}</div>`;
        }

        messageDiv.innerHTML = `
            <div class="message-avatar">${initials}</div>
            <div class="message-bubble">
                <div class="message-content">
                    ${mediaContent}
                    ${textContent}
                    <div class="message-info">
                        ${statusIcon}
                        ${time}
                    </div>
                </div>
            </div>
        `;

        chatMessages.appendChild(messageDiv);
    }

    function updateUnreadBadge(senderId) {
        const badge = document.getElementById(`unread-${senderId}`);
        if (!badge) return;

        axios.get(`${API_BASE}/unread-count`)
            .then(response => {
                const unreadCounts = response.data;
                const count = unreadCounts[senderId] || 0;

                if (count > 0) {
                    badge.textContent = count;
                    badge.style.display = 'inline-block';
                } else {
                    badge.style.display = 'none';
                }
            })
            .catch(error => {
                const currentCount = parseInt(badge.textContent) || 0;
                badge.textContent = currentCount + 1;
                badge.style.display = 'inline-block';
            });
    }

    function moveUserToTop(userId) {
        const userList = document.getElementById('userList');
        if (!userList) return;

        const userItem = userList.querySelector(`[data-user-id="${userId}"]`);
        if (!userItem) return;

        if (userList.firstElementChild === userItem) return;

        userItem.style.transition = 'all 0.3s ease';
        userList.insertBefore(userItem, userList.firstElementChild);

        userItem.style.backgroundColor = '#ecfdf5';
        setTimeout(() => {
            userItem.style.backgroundColor = '';
        }, 1000);
    }

    function clearUnreadBadge(userId) {
        const badge = document.getElementById(`unread-${userId}`);
        if (badge) {
            badge.textContent = '0';
            badge.style.display = 'none';
        }
    }

    function updateMessageReadStatus(messageIds) {
        if (!messageIds || messageIds.length === 0) return;

        messageIds.forEach(messageId => {
            const messageDiv = chatMessages.querySelector(`[data-message-id="${messageId}"]`);
            if (messageDiv) {
                const statusIcon = messageDiv.querySelector('.message-status');
                if (statusIcon) {
                    statusIcon.className = 'fas fa-check-double message-status read';
                }
            }
        });
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function scrollToBottom() {
        setTimeout(() => {
            chatMessages.scrollTop = chatMessages.scrollHeight;
        }, 100);
    }

    // Send message - Uses /admin-chat/send endpoint
    chatForm.addEventListener('submit', function (e) {
        e.preventDefault();

        const message = messageInput.value.trim();
        if (!message && !selectedMediaFile) return;

        const formData = new FormData();
        formData.append('message', message);

        if (selectedMediaFile) {
            formData.append('media', selectedMediaFile);
        }

        if (isAdmin) {
            const receiverId = document.getElementById('receiverId').value;
            if (!receiverId) {
                alert('Pilih pelanggan terlebih dahulu');
                return;
            }
            formData.append('receiver_id', receiverId);
        }

        sendButton.disabled = true;
        messageInput.value = '';
        window.clearMediaPreview();

        axios.post(`${API_BASE}/send`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
        })
            .then(response => {
                appendMessage(response.data.message, false);
                scrollToBottom();

                if (isAdmin && window.selectedUserId) {
                    moveUserToTop(window.selectedUserId);
                }
            })
            .catch(error => {
                console.error('Send error:', error);
                alert('Gagal mengirim pesan: ' + (error.response?.data?.error || 'Unknown error'));
            })
            .finally(() => {
                sendButton.disabled = false;
                messageInput.focus();
            });
    });

    // WebSocket listener
    function setupWebSocketListener() {
        if (!window.Echo) {
            setTimeout(setupWebSocketListener, 100);
            return;
        }

        const channel = `chat.${userId}`;
        const privateChannel = window.Echo.private(channel);

        privateChannel
            .listen('MessageSent', (e) => {
                processIncomingMessage(e);
            })
            .listen('.MessageSent', (e) => {
                processIncomingMessage(e);
            })
            .listen('MessageRead', (e) => {
                updateMessageReadStatus(e.message_ids);
            })
            .listen('.MessageRead', (e) => {
                updateMessageReadStatus(e.message_ids);
            });

        function processIncomingMessage(e) {
            // Only process admin/billing chat messages (strict filter)
            const chatType = e.chat_type || 'cs';
            if (chatType !== 'admin') {
                return; // Ignore non-admin messages (including CS chat)
            }

            const currentUserId = String(userId);
            const eventSenderId = String(e.sender_id);
            const eventReceiverId = String(e.receiver_id);

            // Don't process messages sent by ourselves
            if (eventSenderId === currentUserId) return;

            if (isAdmin) {
                // For billing admin: only process messages FROM customers
                const selectedUserId = String(window.selectedUserId || '');

                // Always move customer to top and play sound when customer sends message
                moveUserToTop(e.sender_id);
                playNotificationSound();

                if (!window.selectedUserId || selectedUserId !== eventSenderId) {
                    // Not viewing this customer's chat - update badge
                    updateUnreadBadge(e.sender_id);
                } else {
                    // Currently viewing this customer's chat - show message
                    appendMessage(e, false);
                    scrollToBottom();
                    axios.post(`${API_BASE}/mark-read/${e.sender_id}`)
                        .catch(err => { });
                }
            } else {
                // For customer: show all incoming billing admin messages
                appendMessage(e, false);
                scrollToBottom();
                playNotificationSound();
                axios.post(`${API_BASE}/mark-read/${e.sender_id}`)
                    .catch(err => { });
            }
        }
    }

    setupWebSocketListener();

    if (isAdmin) {
        loadUnreadCounts();
    }

    // Admin specific: Handle user selection
    if (isAdmin) {
        const userItems = document.querySelectorAll('.user-item');
        const chatTitle = document.getElementById('chatTitle');
        const chatAvatar = document.getElementById('chatAvatar');
        const chatSubtitle = document.getElementById('chatSubtitle');
        const chatInputContainer = document.getElementById('chatInputContainer');
        const receiverIdInput = document.getElementById('receiverId');

        userItems.forEach(item => {
            item.addEventListener('click', function () {
                userItems.forEach(u => u.classList.remove('active'));
                this.classList.add('active');

                const targetUserId = this.dataset.userId;
                const userName = this.dataset.userName;

                window.selectedUserId = targetUserId;
                clearUnreadBadge(targetUserId);

                chatTitle.textContent = userName;
                chatAvatar.style.display = 'flex';
                chatAvatar.innerHTML = getInitials(userName);
                if (chatSubtitle) chatSubtitle.style.display = 'block';
                receiverIdInput.value = targetUserId;
                chatInputContainer.style.display = 'block';

                loadMessages(targetUserId);

                axios.post(`${API_BASE}/mark-read/${targetUserId}`)
                    .catch(err => { });
            });
        });
    } else {
        // Customer: Load messages immediately
        loadMessages();
    }

    // Search functionality for admin
    if (isAdmin) {
        const searchInput = document.querySelector('.chat-search-input');
        if (searchInput) {
            searchInput.addEventListener('input', function (e) {
                const searchTerm = e.target.value.toLowerCase().trim();
                const userItems = document.querySelectorAll('.user-item');

                userItems.forEach(item => {
                    const userName = (item.dataset.userName || '').toLowerCase();
                    const userType = (item.querySelector('.user-type')?.textContent || '').toLowerCase();

                    if (searchTerm === '' || userName.includes(searchTerm) || userType.includes(searchTerm)) {
                        item.style.display = 'block';
                    } else {
                        item.style.display = 'none';
                    }
                });
            });

            searchInput.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') e.preventDefault();
            });
        }
    }
});