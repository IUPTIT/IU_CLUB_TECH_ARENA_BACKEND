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
| `GET /api/rounds` | Lịch, trạng thái ba đêm thi và giờ máy chủ (ai cũng đọc được) |
| `GET /api/rounds/:roundNo/problems?mode=CONTEST\|LAB` | Đề cho thí sinh; trước giờ thi trả 403 `ARENA_LOCKED` |
| `GET /api/admin/overview` | Số đếm tổng quan (mọi vai nội bộ) |
| `GET /api/admin/contestants` | Danh sách thí sinh kèm thông tin liên hệ (Điều phối) |
| `POST /api/admin/contestants/:code/consent` | Duyệt hoặc từ chối phiếu phụ huynh (Điều phối) |
| `GET /api/admin/schools/pending`, `POST /api/admin/schools/merge` | Gộp trường tự nhập vào trường chuẩn (Điều phối) |
| `POST /api/admin/arena/:roundNo/control` | Bù giờ, khóa/mở cổng, chuyển đề dự phòng, đổi lịch (Quản trị Hệ thống) |
| `GET/PUT /api/admin/problems`, `POST .../:id/verify`, `DELETE .../:id` | Ngân hàng đề (Quản trị Đề) |
| `GET /api/admin/audit-logs` | Nhật ký chỉ ghi thêm (Quản trị Hệ thống) |
| `POST /api/submissions` | Thí sinh nộp bài (Lab hoặc bài thi). Bài thi chỉ nhận trong giờ mở cổng, cách lần nộp trước của cùng bài 15 giây |
| `GET /api/submissions?problemId=&mode=` | 20 lần nộp gần nhất của chính mình cho một bài |
| `GET /api/submissions/:id` | Một lần nộp của chính mình |
| `PUT /api/drafts/:key` | Lưu bản nháp (code hoặc khối Blockly) |
| `GET /api/me/progress` | Toàn bộ tiến độ: kết quả bài thi, bài Lab đã giải, mật mã, XP, bản nháp |
| `POST /api/me/ciphers` | Ghi nhận mật mã cuối chương đã giải |
| `GET /api/leaderboards/entries` | Công khai: kết quả theo vòng của từng thí sinh, không có thông tin cá nhân |
| `POST /api/outreach`, `GET /api/outreach/mine` | Thí sinh nộp và xem minh chứng lan tỏa. Chặn trùng đường dẫn, trùng ảnh (theo mã băm), tối đa 10 điểm mỗi vòng |
| `GET /api/admin/outreach` | Hàng đợi duyệt minh chứng (Giám khảo, Điều phối); không có thông tin cá nhân |
| `POST /api/admin/outreach/:id/review` | Giám khảo duyệt hoặc từ chối; Điều phối hủy điểm khi kiểm tra lần 2 |
| `GET /api/leaderboards/publication` | Công khai: bảng nào Tạm thời, bảng nào Chính thức, hạn khiếu nại; kèm dữ liệu đã chốt của bảng Chính thức |
| `POST /api/admin/leaderboards/:scope/publish` | Điều phối công bố tạm thời (mở 48 giờ khiếu nại); Quản trị Hệ thống công bố chính thức khi không còn khiếu nại mở |
| `POST /api/appeals`, `GET /api/appeals/mine` | Thí sinh gửi và xem khiếu nại; chỉ nhận trong 48 giờ sau công bố tạm thời |
| `GET /api/admin/appeals`, `POST /api/admin/appeals/:id/resolve` | Điều phối xem và trả lời khiếu nại |
| `POST /api/admin/arena/:roundNo/article4` | Quản trị Hệ thống cộng 6 điểm theo Điều 4 cho người đã dự vòng, một lần mỗi vòng |
| `POST /api/admin/zalo/manual-code` | Điều phối cấp mã xác thực dùng một lần (15 phút) cho số không nhận được tin Zalo |
| `GET /api/admin/exports/:kind` | Xuất CSV: `leaderboard`, `outreach`, `lucky-draw` (Điều phối), `audit` (Quản trị Hệ thống). Mỗi lần xuất được ghi nhật ký |
| `POST /api/admin/certificates/issue` | Quản trị Hệ thống cấp loạt chứng nhận sau khi Bảng Tổng mùa chính thức, cho người dự từ 2 đêm thi |
| `GET /api/certificates/verify/:certId` | Công khai: tra cứu chứng nhận, chỉ có họ tên, trường lớp, danh hiệu, điểm |
| `GET /api/me/certificate` | Chứng nhận của thí sinh đang đăng nhập |
| `POST /api/me/career-quiz` | Chấm bộ 5 câu hỏi Khám phá Ngành; đúng cả 5 được 10 XP, một lần |
| `POST /api/auth/password/forgot` | Gửi email đặt lại mật khẩu (luôn trả 202, không lộ email có tồn tại hay không) |
| `POST /api/auth/password/reset-by-email` | Đặt mật khẩu mới bằng mã trong email (dùng một lần, hết hạn theo cấu hình) |
| `POST /api/me/consent/resend` | Thí sinh dưới 16 tuổi gửi lại đường dẫn đồng ý cho phụ huynh (10 phút một lần); `channels` rỗng nghĩa là chưa kênh nào gửi được |
| `PUT /api/outreach/:id/image` | Thí sinh tải ảnh minh chứng (PNG/JPG/WebP, tối đa 3 MB) |
| `GET /api/admin/outreach/:id/image` | Giám khảo, Điều phối xem ảnh minh chứng |
| `GET /api/admin/system/health` | Quản trị Hệ thống: cơ sở dữ liệu, số bài nộp theo phút, hàng đợi, bản sao lưu |
| `POST /api/admin/system/backup` | Quản trị Hệ thống: sao lưu ngay (ghi nhật ký `BACKUP_DATA`) |
| `POST /api/admin/problems/:problemId/rejudge` | Quản trị Hệ thống: tính lại điểm một bài từ nhật ký bài nộp (ghi nhật ký `REJUDGE`) |

Token gửi ở header `Authorization: Bearer <token>`. Lỗi trả về dạng `{ "error": { "code", "message", "details" } }`.

## Chưa có

- Máy chấm cody.ript.vn. Kết quả đúng/sai hiện do trình duyệt chấm rồi gửi lên (`judgedBy: browser`); máy chủ tự tra điểm, tính phạt và giờ nộp. Vì thế máy chủ từ chối khởi động ở production, trừ khi đặt `ALLOW_BROWSER_JUDGE=true` để diễn tập. Danh mục bài dựng sẵn nằm ở `src/modules/progress/catalogue.json`, xuất từ `frontend/src/arena/data/problems.ts`.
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

`npm run create-staff -- <email> ["Tên hiển thị"] [vai]` tạo tài khoản hoặc đặt lại mật khẩu. Vai là `judge`, `coordinator`, `problem_admin` hoặc `sys_admin` (mặc định `sys_admin`; tối đa 4 tài khoản `problem_admin`). Mật khẩu sinh ngẫu nhiên và chỉ in ra một lần; cơ sở dữ liệu chỉ lưu bản băm. Sai mật khẩu 5 lần thì tài khoản bị khóa 15 phút.

Mọi thao tác quản trị đều bắt buộc gửi `reason` và được ghi vào nhật ký. Chưa có: chấm lại, cộng 6 điểm Điều 4, duyệt minh chứng, bảng xếp hạng, khiếu nại, chứng nhận (cần hệ thống chấm bài).

## Gửi tin, lưu ảnh, sao lưu

| Biến `.env` | Ý nghĩa |
| --- | --- |
| `OTP_SENDER` | `console` (ghi log), `memory` (test) hoặc `zalo`. Production bắt buộc `zalo` |
| `ZALO_ACCESS_TOKEN`, `ZALO_OTP_TEMPLATE_ID` | Mã truy cập Zalo OA và mã mẫu tin ZNS. Mã truy cập hết hạn sau khoảng 25 giờ; hệ thống chưa tự làm mới |
| `ZALO_CONSENT_TEMPLATE_ID` | Mẫu tin ZNS xin phụ huynh đồng ý (tham số `student_name`, `token`). Để trống thì chỉ gửi bằng email của phụ huynh |
| `EMAIL_SENDER` | `console`, `memory` hoặc `smtp`. Production bắt buộc `smtp` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Hộp thư gửi đi |
| `FRONTEND_URL` | Địa chỉ web, dùng để tạo đường dẫn trong email |
| `UPLOAD_DIR` | Thư mục lưu ảnh minh chứng (mặc định `uploads`) |
| `BACKUP_DIR` | Thư mục lưu bản sao lưu (mặc định `backups`) |

**Sao lưu.** Máy chủ tự sao lưu 2 giờ trước giờ mở đề và 15 phút sau giờ đóng của mỗi vòng. Sao lưu tay: `npm run backup` hoặc nút trong tab Hệ thống. Khôi phục: `npm run restore -- backups/<tên tệp>`, chỉ chạy được trên cơ sở dữ liệu trống. Tệp sao lưu chứa thông tin cá nhân và mật khẩu đã băm, chưa mã hóa và chưa chuyển sang nơi lưu khác: cần tự chép ra ngoài máy chủ.

**Tính lại điểm** không chấm lại bài bằng bộ test mới (việc đó cần máy chấm cody.ript.vn); nó tính lại điểm, số lần sai và thời gian phạt từ kết quả đã ghi.

## Chạy bằng Docker

Cần Docker Desktop đang chạy và file `.env` cạnh `docker-compose.yml` (sao chép từ `.env.example`). File `.env` chỉ được nạp lúc chạy, không đóng vào ảnh.

```bash
docker compose up -d --build     # build ảnh và chạy API ở http://localhost:4000
docker compose logs -f api       # xem log (mã OTP in ở đây khi OTP_SENDER=console)
docker compose ps                # trạng thái, cột STATUS phải là "healthy"
docker compose down              # dừng; ảnh minh chứng và bản sao lưu vẫn giữ trong volume
```

- API nối tới MongoDB theo `MONGODB_URI` trong `.env` (ví dụ Atlas).
- Cổng 4000 đang bận thì đổi cổng ngoài: `API_PORT=4010 docker compose up -d` (PowerShell: `$env:API_PORT=4010; docker compose up -d`).
- Ảnh minh chứng và bản sao lưu nằm trong hai volume `uploads` và `backups`. `docker compose down -v` sẽ xóa cả hai.
- Lệnh quản trị chạy trong container: `docker compose exec api node src/scripts/backup.js`, `docker compose exec api node src/scripts/create-staff.js ...`.
- Sửa mã xong cần build lại: `docker compose up -d --build`.

Không dùng Atlas thì chạy kèm MongoDB trong Docker:

```bash
docker compose -f docker-compose.yml -f docker-compose.local-db.yml up -d --build
```

## Chạy demo trên Render

File `render.yaml` mô tả một dịch vụ web gói miễn phí, vùng Singapore, lấy mã từ nhánh `development`.

1. Render Dashboard → **New → Blueprint** → chọn repo này.
2. Điền ba giá trị Render hỏi:
   - `MONGODB_URI`: chuỗi kết nối Atlas. Nên đổi tên cơ sở dữ liệu ở cuối chuỗi thành `ript_tech_arena_demo` để không lẫn với dữ liệu thật.
   - `CORS_ORIGINS` và `FRONTEND_URL`: địa chỉ trang web trên Render, không có dấu `/` ở cuối. Chưa có thì điền tạm, tạo xong frontend quay lại sửa.
3. Trong Atlas → **Network Access**, cho phép địa chỉ của Render (hoặc `0.0.0.0/0` trong thời gian demo), nếu không máy chủ không nối được cơ sở dữ liệu.
4. Kiểm tra: mở `https://<tên-dịch-vụ>.onrender.com/api/health`, phải thấy `"db":"connected"`.

Giới hạn của gói miễn phí:

- Dịch vụ ngủ sau 15 phút không có ai truy cập, lần gọi đầu sau đó mất khoảng một phút. Mở trang trước buổi demo vài phút.
- Đĩa không lưu lâu dài: ảnh minh chứng và bản sao lưu mất mỗi lần dịch vụ khởi động lại.
- Cổng SMTP 465 và 587 bị chặn, nên không gửi thư thật được.
- Mã OTP in trong mục **Logs** của dịch vụ; Ban Tổ chức cũng cấp mã thay được ở trang Quản trị.
