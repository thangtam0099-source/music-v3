# 🎵 Music Player

Website nghe nhạc đơn giản, chạy local, không cần cloud hay Docker.

---

## Công nghệ sử dụng

| Thành phần | Công nghệ |
|---|---|
| Frontend | HTML5, CSS3, Vanilla JS |
| Backend | Node.js + Express.js |
| Database | SQLite (better-sqlite3) |
| Template | EJS |
| Upload | Multer |
| Auth | Express Session |
| Password | bcrypt |

---

## Cài đặt & Chạy

### 1. Cài Node.js
Tải tại https://nodejs.org (phiên bản 16+ trở lên)

### 2. Clone / Giải nén project
```bash
cd music-player
```

### 3. Cài dependencies
```bash
npm install
```

### 4. Khởi động server
```bash
npm start
```

Mở trình duyệt tại: **http://localhost:3000**

## Lời bài hát đồng bộ

1. Trong **Quản lý bài hát**, mở form thêm hoặc sửa bài. Ở **Quản lý lời bài hát**, chọn **Tìm lời bài hát từ LRCLIB**, mở bản xem trước và đối chiếu album, thời lượng trước khi chọn.
2. Có thể chỉnh lời đã chọn hoặc nhập thủ công. Dán LRC có timestamp vào **Lời đồng bộ**, hoặc nhập **Lời văn bản**. Bật **Hiển thị lời bài hát** rồi lưu bài. Nút **Xóa lời bài hát** xóa nội dung khi lưu form.
3. Trong **Đang phát**, chọn **Lời bài hát**. Với lời đồng bộ, nhấn vào một dòng để phát từ timestamp tương ứng.

Tâm Music tự thêm cột lời bài hát khi khởi động với SQLite hoặc Turso. Tìm kiếm LRCLIB dùng API công khai và không yêu cầu cấu hình mới. Lời được đọc từ cơ sở dữ liệu của Tâm Music mỗi lần mở panel hoặc chuyển bài. Khi panel đang mở, các tab cùng trình duyệt làm mới ngay sau khi lưu. Trong phiên khác, panel làm mới khi lấy lại tiêu điểm hoặc tối đa mỗi 20 giây khi đang phát ở tab hiện hành, tùy kết nối.

Chạy `node --test verify/lyrics.test.js` để kiểm tra định dạng LRC, trạng thái lưu và tìm kiếm LRCLIB.

## Tìm bài hát trên YouTube

1. Chọn hoặc tạo một dự án trên [Google Cloud Console](https://console.cloud.google.com/) và bật [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
2. Trong [Credentials](https://console.cloud.google.com/apis/credentials), chọn **Create credentials → API key**. Trong **API restrictions**, giới hạn khóa cho **YouTube Data API v3**. Các yêu cầu xuất phát từ máy chủ Tâm Music, vì vậy giới hạn theo địa chỉ IP chỉ phù hợp nếu máy chủ có IP gửi cố định.
3. Thêm `YOUTUBE_API_KEY=your_key_here` vào `.env` cạnh `server.js` và khởi động lại bằng `npm start` với Node.js 18 trở lên. Nếu triển khai trên Vercel, thêm biến cùng tên vào **Environment Variables** của dự án và triển khai lại. Giữ khóa trong cấu hình máy chủ.
4. Mở Tâm Music và nhập tên bài. Nếu thư viện không có gợi ý, Tâm Music sẽ dùng tiêu đề video từ YouTube làm gợi ý sau khi bạn ngừng gõ. Chọn một gợi ý để mở trình phát ngay trên trang, hoặc nhấn **Enter** để xem các kết quả. Các [lượt tìm YouTube](https://developers.google.com/youtube/data/determine_quota_cost) dùng chung hạn mức theo dự án.

---

## Tài khoản mặc định

### Admin
| | |
|---|---|
| Username | `admin` |
| Password | `admin123` |
| URL | http://localhost:3000/admin |

### Guest
Tự đăng ký tại http://localhost:3000/register

---

## Cấu trúc thư mục

```
music-player/
│
├── server.js              # Entry point
├── package.json
│
├── database/
│   ├── db.js              # Khởi tạo SQLite
│   └── database.db        # File DB (tự tạo khi chạy)
│
├── uploads/
│   ├── music/             # File mp3
│   └── images/            # Ảnh bìa, logo, banner...
│
├── public/
│   ├── css/style.css      # Toàn bộ CSS
│   └── js/player.js       # Logic phát nhạc
│
├── views/
│   ├── login.ejs          # Trang đăng nhập
│   ├── register.ejs       # Trang đăng ký
│   ├── home.ejs           # Trang guest
│   └── admin.ejs          # Trang admin
│
├── routes/
│   ├── auth.js            # Login / Register / Logout
│   ├── guest.js           # Trang chủ
│   └── admin.js           # Toàn bộ admin
│
└── middleware/
    ├── auth.js            # Kiểm tra quyền
    └── upload.js          # Cấu hình Multer
```

---

## Tính năng

### 👥 Guest
- Xem danh sách bài hát (ảnh, tên, ca sĩ, album)
- Phát nhạc với HTML5 Audio Player
- Play / Pause / Bài trước / Bài sau
- Thanh tiến trình + thời lượng + âm lượng
- Tìm kiếm theo tên bài / ca sĩ
- Sắp xếp: Mới nhất / A→Z
- Phím tắt: Space (play/pause), ← → (chuyển bài)

### 🔧 Admin
- Dashboard thống kê
- Thêm / Sửa / Xóa bài hát (upload mp3 + ảnh bìa)
- Cài đặt giao diện: Logo, Banner, Background trang chủ, Background Login

---

## Giới hạn upload

| Loại file | Định dạng chấp nhận | Giới hạn |
|---|---|---|
| Nhạc | .mp3 | 20MB |
| Ảnh | .jpg .jpeg .png .webp | 20MB |

---

## Lưu ý

- Database tự tạo ở `database/database.db` khi chạy lần đầu
- Tài khoản admin mặc định tự tạo nếu chưa có
- Xóa bài hát sẽ xóa luôn file mp3 và ảnh trên disk
- Dùng `npm run dev` để chạy với nodemon (tự reload khi sửa code)
"# music-v3" 

## Phát âm thanh YouTube

Player dùng một thẻ `audio` toàn cục cho nhạc thư viện và stream YouTube. Khi stream lỗi, player báo lỗi để người nghe thử lại. Media Session cung cấp metadata và các nút điều khiển hệ thống khi trình duyệt hỗ trợ.

### Chạy local

Cài Node.js 22 và [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation). Bản Python cần gói `yt-dlp[default]` và Node.js trong PATH. Có thể đặt `YT_DLP_PATH` thành đường dẫn tuyệt đối tới executable.

```sh
cd stream-backend
npm ci
npm start
```

Backend chạy ở cổng 10000. Với frontend chạy riêng trên máy, đặt `STREAM_BACKEND_URL=http://localhost:10000` trong `.env` ở thư mục gốc rồi chạy ứng dụng bằng `npm start`.

### Render và Vercel

Tạo Render Web Service với runtime Docker và Root Directory là `stream-backend`. Dockerfile cài Node.js, Python và yt-dlp. Sau khi deploy, đặt `STREAM_BACKEND_URL=https://TEN-DICH-VU.onrender.com` trong Environment Variables của Vercel rồi redeploy. CORS mặc định cho `https://tammusic.vercel.app` và localhost. Thêm origin khác qua `FRONTEND_ORIGINS` phân cách bằng dấu phẩy.

API nhận `GET /api/stream?videoId=YOUTUBE_ID`. Với request không có Range, yt-dlp ghi audio ra stdout. Với Range, backend chuyển yêu cầu byte tới CDN từ Render để hỗ trợ tua. URL CDN được cache tối đa 3 phút trên mỗi instance. `Content-Type` là `audio/mp4` hoặc `audio/webm`.

Trình duyệt và hệ điều hành quyết định khả năng phát nền, đặc biệt khi khóa màn hình hoặc tiết kiệm pin. Render có thể ngủ khi không hoạt động và YouTube có thể từ chối stream. Theo dõi băng thông khi triển khai. Chỉ sử dụng với nội dung bạn có quyền phát và phù hợp điều khoản của YouTube.
