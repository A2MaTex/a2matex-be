# Specification Quality Checklist: Chia sẻ bản dùng thử riêng tư (private beta)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-12-15
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

### Vòng kiểm tra 1 — pass, không phải sửa

Quét phần Requirements và Key Entities tìm tên lớp, tên hàm, tên cột, tên topic, tên công
nghệ (`buildProductSnapshot`, `betaReleaseId`, `grantSource`, Kafka, Prisma, R2, Resend,
`@@unique`…): **không có kết quả nào**. FR-001…FR-059 viết bằng ngôn ngữ nghiệp vụ — "con
trỏ bản dùng thử hiện hành" thay cho tên cột, "bước quét và biên dịch" thay cho tên topic,
"kênh" thay cho tên enum.

Chi tiết kỹ thuật chỉ xuất hiện ở hai mục hợp lệ: **Clarifications** (ghi nguyên văn quyết
định của chủ repo, gồm cả lý do kỹ thuật của từng lựa chọn) và **Rủi ro đã biết**. Cả hai là
ghi chép quyết định, không phải yêu cầu, nên giữ nguyên là đúng chỗ.

Số liệu kiểm đếm: 59 functional requirement, 10 success criteria, 5 user story, 0 marker
`[NEEDS CLARIFICATION]`, 0 placeholder template còn sót.

### Vòng kiểm tra 2 — tìm thấy lỗi thật, đã sửa

Vòng 1 chỉ kiểm **hình thức** (rò rỉ kỹ thuật, placeholder, số đếm) chứ không kiểm **xuất
xứ** — tức mỗi MUST có truy ngược được về một quyết định chủ repo đã thật sự đưa ra hay không.
Kiểm lại thì thấy hai yêu cầu bắt buộc được nâng lên từ mục *"đề xuất, chờ xác nhận"* của tài
liệu nguồn mà chưa hỏi ai:

- **FR-030** (chỉ mời được sau khi có bản dùng thử) — ảnh hưởng tới luồng thao tác của
  publisher, nên đã hỏi lại. Chủ repo **giữ nguyên**.
- **FR-029** (cấm tự mời chính mình) — đã hỏi kèm câu về quyền chủ sở hữu. Chủ repo chọn
  **chủ sở hữu tự động chạy được bản dùng thử của mình**, nên FR-029 đứng vững và phát sinh
  thêm FR-049b, FR-049c cùng hai kịch bản nghiệm thu mới ở User Story 3.

Vi phạm này chạm thẳng Nguyên tắc V của constitution: lựa chọn chưa chốt phải nằm ở
`[NEEDS CLARIFICATION]` hoặc Assumptions, không được tự quyết thay — kể cả khi có một phương
án rõ ràng hợp lý hơn.

Ba điểm yếu khác đã sửa trong cùng vòng:

- **Thêm FR-021a**: bắt buộc trường kênh luôn có giá trị. Giá trị trống trong khoá duy nhất
  của PostgreSQL sẽ vô hiệu hoá chính ràng buộc mà FR-019/FR-020 dựa vào — đúng cái bẫy đã
  làm mất chốt chặn trùng ở đợt tách ví trước đó.
- **Viết lại SC-002**: bản cũ ("95% hoàn tất trong cùng khoảng thời gian luồng công khai đang
  đạt được") không có mốc số nào trong spec nên không đo được. Đổi thành ngưỡng tương đối
  **không chậm quá 20%** so với luồng công khai đo cùng môi trường.
- **Thêm FR-049a**: quyết định "người đã chấp nhận tự theo bản dùng thử mới" trước đó chỉ nằm
  trong một kịch bản nghiệm thu, không có yêu cầu nào mang nó — `/speckit-tasks` sẽ không sinh
  việc cho nó.

Quét rò rỉ kỹ thuật cũng đã chạy lại trên **toàn bộ** tài liệu (vòng 1 chỉ quét từ Functional
Requirements tới Key Entities), trừ hai mục miễn trừ có chủ đích là Clarifications và Rủi ro
đã biết. Kết quả: 2 dòng chứa chữ "API", cả hai nằm ở Assumptions và Out of Scope và đều dùng
để mô tả ranh giới phạm vi ("spec chỉ định nghĩa hợp đồng API") chứ không phải yêu cầu kỹ
thuật — giữ nguyên.

### Vòng kiểm tra 3 — bốn tuyên bố SAI, đã sửa

Chạy sau khi plan đã viết xong, qua hai việc: đối chiếu với
`docs/a2matex-share-project-implementation-v3.md` (tài liệu viết độc lập), và ép thử chính lựa
chọn kiến trúc ở quyết định #1 thay vì bảo vệ nó.

Khác vòng 1 và 2 — vốn kiểm **hình thức** và **xuất xứ** — vòng này kiểm **tính đúng với code
thật**. Cả bốn phát hiện đều là tuyên bố sai, không phải chi tiết bỏ ngỏ:

| Spec nói | Thực tế đo được | Sửa thành |
|---|---|---|
| Hai kênh độc lập, chỉ cần tách ô chờ | Ô chờ bị chiếm sớm hơn một bậc, ở bản đông cứng workflow | FR-008a, FR-008b |
| Ô chờ chỉ cần phân biệt theo loại | Lượt quét chết vì hạ tầng vẫn chiếm ô chờ và khoá publisher | FR-008c, FR-008d |
| Con trỏ không lùi về bản cũ (FR-018) | Không có gì bảo đảm điều đó; kênh công khai không gặp vì nó không tự đặt con trỏ | FR-018a, FR-018b |
| Gửi thư sau khi hết lượt thử lại (FR-051) | Hạ tầng hàng đợi không cho handler biết nó ở lượt thứ mấy | FR-051 đảo thành MUST NOT; còn 3 mẫu thư |

Thêm một ràng buộc cơ sở dữ liệu bị bỏ sót: ràng buộc kiểm tra sẵn có ép trường "người cấp"
phải rỗng với mọi nguồn cấp không phải admin → FR-036a.

Các mục đã sửa theo trong cùng vòng: kịch bản nghiệm thu của User Story 1 và User Story 4,
mục Edge Cases, bảng Rủi ro đã biết, SC-003, và hai quyết định ở vòng 1 được đánh dấu là đã
bị vòng sau sửa thay vì viết lại lịch sử.

**Bài học ghi lại**: bốn lỗi này không lộ ra khi đọc spec, chỉ lộ khi **đọc thân hàm** và khi
**hỏi "cái này hỏng thì sao"**. Vòng 1 và 2 đều pass sạch mà vẫn để lọt cả bốn.

### Ghi chú cho `/speckit-plan`

- **FR-019…FR-025 là phần nặng nhất và rủi ro nhất.** Việc rà soát mọi nơi đang đọc quyền
  truy cập phải tách thành các công việc riêng, không trộn vào công việc tính năng. Lỗi ở đây
  biểu hiện bằng số liệu doanh thu sai chứ không phải bằng lỗi chạy.
- **FR-057 (không hồi quy luồng công khai) cần kịch bản kiểm thử chủ động**, không chỉ là một
  câu khẳng định — đặc biệt là khẳng định lượt dựng công khai *vẫn* dừng lại chờ admin duyệt
  sau khi thêm nhánh tự chấp nhận cho lượt dựng riêng tư.
- **Constitution Nguyên tắc II**: FR-058 đã ghi rõ mọi route mới phải kèm seed phân quyền
  trong cùng thay đổi. Nhắc lại ở tasks vì đây là lỗi đã xảy ra thật trước đây.
- **Constitution Nguyên tắc III**: FR-059 đòi migration áp dụng sạch trên cơ sở dữ liệu rỗng.
  Riêng việc đổi khoá duy nhất của bảng quyền cần kiểm tra thêm trên bản sao dữ liệu thật.

### Trạng thái

**19 quyết định** đã chốt qua năm vòng (2026-12-15 vòng 1–3, 2026-12-16 vòng 4–5). Không còn
mục nào treo. 70 functional requirement, 10 success criteria, 5 user story.

Spec và plan đã xong, sẵn sàng cho `/speckit-tasks`.

**Cổng chặn đã gỡ** (2026-12-16). Mọi hành vi PostgreSQL mà plan dựa vào đã được chạy thật trên
PostgreSQL 17.12 — khớp phiên bản production. Bốn khẳng định đều đúng, và phép đo tìm thêm một
ràng buộc không bản thiết kế nào trước đó có: giá trị thêm vào enum đang có không dùng được
trong cùng transaction, nên migration tách làm hai file.

**Còn phải đo khi implement**: migration thật chạy sạch trên cơ sở dữ liệu rỗng, và khoá ngoại
chặn xoá bản phát hành đã có phiên chạy. Hai mục này cần schema thật, không dựng lại bằng bảng
nháp được.
