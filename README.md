# RIPT Tech Arena – Backend

Máy chủ cho website cuộc thi RIPT Tech Arena 2026–2027. Node.js (Express 5) + MongoDB (Mongoose).

## Chạy trên máy

Cần Node.js 22 trở lên và một MongoDB đang chạy.

```
npm install
cp .env.example .env      # rồi sửa MONGODB_URI, JWT_SECRET
npm run seed              # nạp danh mục trường
npm run dev               # http://localhost:4000
npm test                  # test tự mở MongoDB trong bộ nhớ, không cần MongoDB ngoài
```

## API hiện có

| Đường dẫn | Việc |
|---|---|
| `GET /api/health` | Kiểm tra máy chủ và cơ sở dữ liệu |
| `GET /api/provinces` | Danh sách tỉnh, thành kèm miền |
| `GET /api/schools?province=&q=` | Tìm trường THPT, không cần gõ dấu |
| `POST /api/auth/otp/request` | Gửi mã OTP tới số Zalo |
| `POST /api/auth/otp/verify` | Nhập mã, nhận `phoneToken` (30 phút) |
| `POST /api/contestants` | Đăng ký hồ sơ (cần `phoneToken`) |
| `POST /api/auth/login` | Đăng nhập chung: `account` là số Zalo hoặc email, kèm `password`. Trả `role` là `contestant` (kèm `sessionToken`) hoặc `admin` (kèm `staffToken`). Sai 5 lần khóa 15 phút |
| `POST /api/auth/password/reset` | Quên mật khẩu: kèm vé số điện thoại, đặt mật khẩu mới và mở phiên |
| `GET /api/me`, `PATCH /api/me` | Xem và sửa hồ sơ của mình (cần `sessionToken`) |
| `POST /api/consent/confirm` | Phụ huynh xác nhận đồng ý bằng mã trong đường dẫn |
| `POST /api/auth/staff/login` | Ban Tổ chức đăng nhập bằng email và mật khẩu, trả `staffToken` (12 giờ) |
| `GET /api/staff/me` | Thông tin tài khoản Ban Tổ chức đang đăng nhập |

Token gửi ở header `Authorization: Bearer <token>`. Lỗi trả về dạng `{ "error": { "code", "message", "details" } }`.

## Chưa có

- Bộ gửi OTP và thông báo qua Zalo thật. Hiện chỉ có `OTP_SENDER=console` (in ra log) nên máy chủ từ chối khởi động ở `NODE_ENV=production`.
- Thư nhắc phụ huynh mới được ghi ra log, chưa gửi email thật.
- Phân quyền Ban Tổ chức, đề bài, chấm bài, xếp hạng, lan tỏa, khiếu nại, chứng nhận.

## Quy trình làm việc

1. Tạo nhánh `feat/<tên>` từ `development`.
2. Commit theo cú pháp `feat(<phạm vi>): <mô tả>`.
3. Merge nhánh vào `development`.
4. Sau khi review, mở pull request `development` → `main`.

Giao diện nằm ở kho [IU_CLUB_TECH_ARENA](https://github.com/IUPTIT/IU_CLUB_TECH_ARENA).


## Tài khoản Ban Tổ chức

`npm run create-staff -- <email> ["Tên hiển thị"]` tạo tài khoản hoặc đặt lại mật khẩu. Mật khẩu sinh ngẫu nhiên và chỉ in ra một lần; cơ sở dữ liệu chỉ lưu bản băm. Sai mật khẩu 5 lần thì tài khoản bị khóa 15 phút. Các API quản trị (duyệt bài, nhật ký, điều hành vòng thi) chưa có.
