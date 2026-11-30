# Rà soát bảo mật chatbot

Ngày rà soát: 18-11-2026. Đã rà soát code và áp dụng/xác minh các migration chatbot trên Supabase; không gọi nhà cung cấp LLM.

## Đã sửa

- Chatbot không còn dùng client `service_role`. Cấu hình runtime chỉ được đọc qua JWT backend riêng với role `revhub_chatbot_reader`; role này không có quyền trực tiếp trên bảng hoặc sequence và chỉ được `EXECUTE` hàm đọc allowlist. Hàm không nhận tham số và chỉ trả cấu hình chatbot.
- Bảng cài đặt bật RLS, thu hồi quyền trực tiếp từ `PUBLIC`, `anon`, `authenticated`, chatbot reader và `service_role`; backend admin chỉ đọc qua service client. Ghi cài đặt qua hàm SQL có kiểm tra lại role `ADMIN`, khóa optimistic version, cập nhật và audit cùng transaction.
- Tắt chatbot bằng env hoặc cài đặt DB sẽ chặn tư vấn. Không đọc được settings cũng fail-closed, chỉ trả câu cố định chưa sẵn sàng, không gợi ý xe và không gọi provider. API công khai không tiết lộ provider/model.
- Phiên có ID ngẫu nhiên, ràng buộc IP, tối đa 5 phiên/IP, 20 lượt/phiên, 30 phút; giới hạn IP 20 request/phút, giới hạn tổng session và cache idempotency đều có trần bộ nhớ. Tin nhắn phải có idempotency UUID.
- Quota chung đếm request chat và model-list của admin trước khi gọi provider; cả lỗi cũng tính. Model list có cache TTL 5 phút. Fallback nếu được cấu hình chỉ dùng thêm tối đa một lần và cùng quota. Circuit breaker khóa provider khi lỗi lặp, sai quyền/model hoặc hết quota.
- Slot chỉ chấp nhận `budgetMaxVnd` và `inseamCm`, được kiểm tra phạm vi. Bộ lọc chủ đề chặn câu hỏi ngoài tư vấn xe. Dữ liệu người dùng không được gửi sang provider.
- Provider base URL phải là HTTPS, không có thông tin đăng nhập/query/fragment và không được trỏ tới host/IP private cục bộ; chuyển hướng bị chặn, timeout có giới hạn, response body giới hạn 256/512 KiB. Khóa Google gửi trong header, không nằm trong URL.
- Phản hồi từ LLM chỉ được chấp nhận khi trùng chính xác template backend sau chuẩn hóa khoảng trắng; nếu khác, backend dùng template. Frontend render text React bình thường và dựng product link từ UUID.

## Còn rủi ro hoặc phụ thuộc triển khai

- Các migration chatbot đã được áp dụng lên project Supabase ngày 18-11-2026: settings, policy catalog và thu hẹp ACL catalog. Migration settings được điều chỉnh để không dùng `ALTER ROLE` (managed Supabase từ chối thao tác đó); migration tạo role với quyền mặc định hạn chế và dừng nếu role tồn tại có thuộc tính không an toàn.
- `CHAT_DB_ROLE_JWT` phải là JWT được ký bằng cấu hình ký của project với claim role `revhub_chatbot_reader`; token thiếu/sai/hết hạn sẽ làm chatbot fail-closed. Token phải ở backend và được xoay trước khi hết hạn.
- Đã xác minh trên project deployed: RLS bật; policy `anon` chỉ SELECT model `is_active=true` và `deleted_at IS NULL`; `anon` không có SELECT toàn bảng hay quyền ghi, chỉ đọc được các cột allowlist. Các quyền đã được xác minh bằng catalog metadata, chưa chạy REST smoke test bằng anon key.
- Bộ đếm quota, rate limit, phiên, circuit breaker và idempotency chỉ nằm trong bộ nhớ tiến trình. Restart hoặc chạy nhiều instance làm mất/chia state. Không có IP daily cap hay captcha/challenge. Những phần này cần hạ tầng chia sẻ trước khi scale hoặc mở công khai với lưu lượng lớn.
- Bậc phù hợp tư thế luôn là `UNKNOWN`; gợi ý có thể ưu tiên hãng/loại xe được nhắc tới và lọc ngân sách. Không dùng ngưỡng chạm đất chưa hiệu chỉnh, không suy luận pháp lý, tải trọng, tồn kho, giá lăn bánh hoặc khả năng vừa xe.
- UI admin đã có chọn/tắt provider và model fallback. Cấu hình chỉ lưu được sau khi provider được cấu hình trên backend.
- Vì bộ kiểm tra claim an toàn hiện đòi đầu ra khớp template, provider thật thường sẽ bị degrade về template. Đây là hành vi an toàn cho tới khi có validator kiểm chứng mọi thông số/tên/giá trước khi chấp nhận văn bản sinh.

## Cập nhật sau rà soát

- Admin có thể cấu hình fallback provider/model mà không đưa khóa API lên frontend.
- Truy vấn catalog chatbot tăng giới hạn từ 50 lên 1000 model để bao phủ catalog hiện có.
- Gợi ý ưu tiên loại xe hoặc hãng được người dùng nhắc đến và lọc ngân sách; mức phù hợp tư thế vẫn giữ `UNKNOWN`, không suy luận từ chiều cao yên chưa hiệu chỉnh.
- DB settings hiện giữ chatbot tắt, provider `mock`, chưa cấu hình fallback (version 1). Migration đã deploy không bật provider hoặc gọi LLM.
- Chưa xác minh JWT role claim qua HTTP: `CHAT_DB_ROLE_JWT` vẫn phải được cấu hình backend bằng token ký hợp lệ có role claim `revhub_chatbot_reader`; nếu thiếu/sai, chatbot vẫn fail-closed.
- Chưa chạy REST smoke test bằng anon key hoặc gọi provider. Cần thực hiện sau khi JWT và môi trường backend được cấu hình, trước khi bật chatbot hay thêm LLM API key.

## Kiểm tra offline

- Backend TypeScript: `npm run lint` — đạt.
- Backend Jest: `npm test -- --runInBand` — 11 suite, 37 test đạt; toàn bộ fake/mock, không gọi mạng.
- Frontend production build: `npm run build` — đạt.
- Migration SQL đã chạy thành công; đã xác minh role grants, RLS, policy catalog và quyền cột qua metadata/ACL trên project deployed.
- Chưa chạy REST smoke test bằng anon key, Supabase RLS advisor hoặc provider smoke test.
