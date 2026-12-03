# YTM Synced Lyrics

Chrome Extension (Manifest V3) mang tính năng chạy lời bài hát theo đúng thời gian thực (time-synced lyrics) lên **YouTube Music Web** (`music.youtube.com`), hiển thị trực tiếp bên trong tab **Lyrics** gốc của YouTube Music.

## Tính năng
- **Ưu tiên nguồn gốc YouTube Music**: Lấy trực tiếp `timedLyricsData` theo `videoId` qua InnerTube API (`ANDROID_MUSIC`), khớp chuẩn xác theo từng bản nhạc.
- **Dự phòng thông minh qua LRCLIB**: Tự động tìm kiếm trên LRCLIB nếu bài hát chưa có timed lyrics gốc trên YouTube Music.
- **Tích hợp ngay trong tab Lyrics gốc**: Tự động làm nổi bật câu đang hát, cuộn mượt theo nhạc, hỗ trợ chuyển nhanh về **Lời gốc** bất cứ lúc nào.
- **Click để tua**: Bấm vào bất kỳ dòng lời nào để tua nhạc tới đúng đoạn đó.
- **Chỉnh độ trễ (`-0.2s` / `+0.2s`)** và **tìm kiếm thủ công** khi cần chọn bản lyric khác.

## Cài đặt
1. Tải file `.zip` từ mục **Releases** và giải nén (hoặc clone repo này).
2. Mở Chrome → truy cập `chrome://extensions/`.
3. Bật **Developer mode** ở góc trên bên phải.
4. Nhấn **Load unpacked** và chọn thư mục chứa `manifest.json`.
5. Mở `https://music.youtube.com`, phát nhạc và mở tab **Lời bài hát (Lyrics)**.
