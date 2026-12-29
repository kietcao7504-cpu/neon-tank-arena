# NEON TANK — Chiến Đội Lớp Học

Trò chơi bắn xe tăng Co-op phong cách **Neon Sci-Fi** chạy realtime trên trình duyệt (điện thoại & máy tính), hỗ trợ ổn định **40+ máy chơi cùng lúc**, tự động ghép phòng ngẫu nhiên cân bằng (~10 máy/phòng, không cần chờ đủ người).

- **3 vòng quái tăng dần độ khó**: Đợt 1 (Drone trinh sát) → Đợt 2 (Quân đoàn thiết giáp) → Đợt 3 (**Siêu Boss: Lõi Hủy Diệt Omega** có 2 giai đoạn).
- **3 loại đạn vô hạn, đổi tự do**: ⚡ Liên thanh (nhanh/xa) • 🔥 Chùm tia (cận chiến) • 💥 Đại bác nổ lan (AoE).
- **4 vật phẩm rơi trong trận**: ❤️ Hồi máu • ⚡ Nâng cấp súng (tối đa cấp 3) • 🛡️ Khiên năng lượng • 🚀 Tăng tốc bắn & chạy.
- **Điều khiển kiểu Brawl Stars**: Joystick trái di chuyển, nút Bắn/Ngắm phải (chạm là tự ngắm, kéo nhẹ là ngắm tay), 3 nút đổi đạn to rõ. Trên máy tính dùng `WASD` + Chuột + phím `1/2/3`.
- **Trang Giáo Viên (`/teacher`)**: Chiếu mã QR lớn, theo dõi trực tiếp từng phòng, % máu Boss, bảng MVP toàn lớp và nút đặt lại tất cả phòng.
- **Thông điệp cuối trận**: Pháo hoa Neon rực rỡ cùng lời nhắn & nút lưu ảnh kỷ niệm:
  - *"Thầy Kiệt chúc các bạn hạnh phúc trên con đường mình đã chọn"*
  - *"Chọn làm điều mình tin, tin vào điều mình làm"*

---

## 1. Chạy thử ngay trên máy thầy (Local / Wi-Fi lớp học)

1. Nhấp đúp file **`Mo_Game_Local.command`** (hoặc mở Terminal chạy `npm install && npm start`).
2. Trình duyệt sẽ tự mở:
   - Trang Giáo Viên & Mã QR: `http://localhost:3000/teacher`
   - Giao diện Học sinh: `http://localhost:3000`
3. Học sinh cùng Wi-Fi quét mã QR trên bảng là vào bắn ngay.

---

## 2. Đưa lên Internet miễn phí với Render (2 phút)

1. Tạo 1 repository mới trên **GitHub** (ví dụ `neon-tank-arena`) và đẩy toàn bộ thư mục này lên:
   ```bash
   git init
   git add .
   git commit -m "Initial Neon Tank Arena"
   git branch -M main
   git remote add origin https://github.com/<ten-cua-thay>/neon-tank-arena.git
   git push -u origin main
   ```
2. Đăng nhập [Render.com](https://render.com) (dùng tài khoản GitHub, không cần thẻ tín dụng).
3. Chọn **New + → Blueprint** (hoặc **Web Service**) và chọn repo `neon-tank-arena`.
   - File `render.yaml` đã cấu hình sẵn: `plan: free`, `buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /health`.
4. Nhấn **Apply / Create Web Service** và chờ ~1 phút để Render cấp link `https://...onrender.com`.
5. Truy cập `https://<link-cua-thay>.onrender.com/teacher` để lấy mã QR cố định chiếu lên bảng cho học sinh (4G hay Wi-Fi đều vào mượt!).

> **Lưu ý nhỏ với gói Render Free:** Server miễn phí sẽ ngủ đông nếu không có ai truy cập trong 15 phút. Trước giờ học khoảng **1 phút**, thầy chỉ cần mở sẵn trang `/teacher` trên máy tính để đánh thức server — sau đó cả 40 học sinh quét QR sẽ vào ngay tức thì.

---

## 3. Chạy kiểm thử tải 40 người chơi

```bash
npm test
```

Script `test/load-test.js` tự kiểm tra HTTP endpoints, kết nối đồng thời 1 giáo viên + 40 học sinh WebSocket, xác nhận chia phòng ngẫu nhiên cân bằng, kiểm tra hiệu năng tick server, và mô phỏng thắng trọn 3 vòng Boss cùng đúng thông điệp chúc mừng của Thầy Kiệt.
