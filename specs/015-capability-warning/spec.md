# Feature Specification: Cảnh báo quyền nhạy cảm trên trang chi tiết sản phẩm

**Feature Branch**: `feat/capability-warning` (sẽ tách từ `staging`)

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Bổ sung requiredCapabilities (đã hydrate name/description/isSensitive từ bảng Capability) vào API chi tiết sản phẩm công khai, để trang product detail hiện cảnh báo khi release hiện tại cần ít nhất một capability nhạy cảm. Nguồn đọc là bản dựng workflow của release hiện tại. Hành vi fail-closed khi thiếu dữ liệu. Chỉ áp dụng cho endpoint detail."

---

## Bối cảnh

Mỗi sản phẩm trên sàn là một workflow chạy trên điện thoại của người mua. Workflow đó cần
những quyền cụ thể trên máy — điều khiển thao tác, chụp màn hình. Danh mục quyền đã tồn tại
trong hệ thống, mỗi quyền có tên, mô tả, và một cờ đánh dấu quyền đó có nhạy cảm hay không.

Danh sách quyền của từng bản phát hành cũng đã tồn tại: nó được tính lúc biên dịch workflow
và được ghi vào gói cài đặt giao cho launcher. **Thứ duy nhất còn thiếu là người mua không
nhìn thấy nó.** Họ trả tiền trước, rồi mới biết sản phẩm xin quyền gì khi launcher chạy.

### Dữ liệu thật trên production, đọc ngày 2026-12-10

| | |
|---|---|
| Số quyền trong danh mục | **2** — `android.device.control`, `android.screen.capture` |
| Trong đó nhạy cảm | **2 / 2** |
| Sản phẩm đang hiển thị công khai | **8** |
| Sản phẩm cần ít nhất 1 quyền nhạy cảm | **8 / 8** |

Nghĩa là ở thời điểm này, **mọi sản phẩm công khai đều sẽ hiện cảnh báo**. Đó không phải lỗi
thiết kế mà là hiện trạng danh mục: cả hai quyền đang có đều đụng tới điện thoại người dùng.
Cảnh báo chỉ trở nên có tính chọn lọc khi danh mục có thêm quyền không nhạy cảm. Sản phẩm duy
nhất trong cơ sở dữ liệu không cần quyền nào (`Test runtime connection`) đang ở trạng thái lưu
trữ nên không ra sàn.

### Vì sao là lúc này

Luồng mua hàng và cấp phép chạy đã hoàn chỉnh. Người mua có thể trả tiền cho một sản phẩm
sẽ điều khiển điện thoại của chính họ mà không được báo trước một chữ nào. Dữ liệu để báo
thì đã nằm sẵn trong cơ sở dữ liệu, không cần thu thập thêm.

---

## Clarifications

### Session 2026-12-10

- **Q**: Đọc danh sách quyền từ nguồn nào, khi trong cơ sở dữ liệu có hai bản sao (bản dựng
  biên dịch và bản đông cứng lúc tạo revision)?
  **A**: Đọc từ **bản dựng biên dịch** (`runtimeIr.requiredCapabilities`) — đúng mảng được
  chép vào gói cài đặt mà launcher nhận, nên cảnh báo khớp với quyền máy thật sự xin.
- **Q**: Khi không đọc được quyền (bản dựng trống, hoặc mã quyền không còn trong danh mục)
  thì API trả gì?
  **A**: **Fail-closed** — vẫn cảnh báo. Không bao giờ im lặng bỏ qua.
- **Q**: Phạm vi lần này gồm cả trang danh sách không?
  **A**: **Chỉ trang chi tiết**. Trang danh sách giữ nguyên.

### Session 2026-12-10 (vòng 2)

- **Q**: Mô tả quyền trong danh mục đang là tiếng Anh viết cho lập trình viên đọc. Người mua
  Việt sẽ đọc đúng đoạn đó. Xử lý sao?
  **A**: **Trả nguyên văn, phía hiển thị tự lo.** Hệ thống không dịch, không viết lại, không
  sửa danh mục trong phạm vi này.
- **Q**: Biểu thị "không xác định được quyền" (FR-006) bằng hình thức nào?
  **A**: **Một trường cờ riêng**, tách khỏi danh sách quyền. Phía hiển thị phân biệt được ba
  trạng thái: không cần quyền nào / có quyền / không biết.
- **Q**: Dữ liệu để nghiệm thu trên môi trường phát triển lấy ở đâu, khi môi trường đó chưa có
  bản phát hành nào?
  **A**: **Chèn dữ liệu trực tiếp**, phủ đủ bốn ca. Tính năng chỉ đọc nên dữ liệu tổng hợp là đủ.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Người mua thấy sản phẩm xin quyền gì trước khi trả tiền (Priority: P1)

Người mua mở trang chi tiết một sản phẩm. Ngoài mô tả, ảnh và giá, họ thấy danh sách quyền mà
sản phẩm cần trên máy họ, mỗi quyền có tên và một câu giải thích. Nếu trong đó có quyền nhạy
cảm, trang hiện một cảnh báo rõ ràng.

**Why this priority**: Đây là toàn bộ giá trị của tính năng. Không có nó, người mua ra quyết
định mua trong tình trạng không biết sản phẩm sẽ làm gì với điện thoại của mình.

**Independent Test**: Mở trang chi tiết một sản phẩm công khai bất kỳ trên dữ liệu hiện tại và
kiểm tra danh sách quyền trả về khớp với quyền ghi trong gói cài đặt của đúng bản phát hành đó.

**Acceptance Scenarios**:

1. **Given** một sản phẩm công khai mà bản phát hành hiện tại cần `android.device.control`,
   **When** người mua xem trang chi tiết, **Then** phản hồi chứa đúng một quyền, kèm tên, mô tả
   và dấu hiệu quyền đó nhạy cảm.
2. **Given** một sản phẩm cần cả `android.device.control` và `android.screen.capture`,
   **When** người mua xem trang chi tiết, **Then** phản hồi chứa đủ hai quyền theo một thứ tự
   ổn định giữa các lần gọi.
3. **Given** cùng một sản phẩm nhưng quản trị viên vừa phát hành bản mới cần thêm quyền,
   **When** người mua tải lại trang, **Then** danh sách phản ánh bản phát hành **hiện tại**,
   không phải bản cũ.

---

### User Story 2 - Sản phẩm không đụng tới quyền nhạy cảm thì không bị cảnh báo oan (Priority: P2)

Một sản phẩm chỉ gồm các bước không cần quyền nhạy cảm hiển thị bình thường, không có cảnh báo.

**Why this priority**: Cảnh báo chỉ có giá trị khi nó phân biệt được. Nếu mọi sản phẩm đều bị
dán nhãn như nhau thì người mua học cách bỏ qua nó. Hiện tại chưa có sản phẩm công khai nào rơi
vào ca này, nhưng hành vi phải đúng ngay từ đầu để lúc danh mục quyền mở rộng không phải sửa lại.

**Independent Test**: Dựng một bản phát hành có danh sách quyền rỗng và kiểm tra trang chi tiết
trả về danh sách rỗng, không có dấu hiệu cảnh báo.

**Acceptance Scenarios**:

1. **Given** một sản phẩm công khai mà bản phát hành hiện tại không cần quyền nào,
   **When** người mua xem trang chi tiết, **Then** danh sách quyền rỗng, cờ "không xác định được
   quyền" **tắt**, và không có cảnh báo — phân biệt rõ với ca ở User Story 3.
2. **Given** một sản phẩm chỉ cần quyền **không** nhạy cảm, **When** người mua xem trang chi
   tiết, **Then** quyền đó vẫn được liệt kê nhưng không kích hoạt cảnh báo.

---

### User Story 3 - Dữ liệu quyền không đọc được thì vẫn cảnh báo (Priority: P3)

Nếu hệ thống không xác định được bản phát hành cần quyền gì — bản dựng thiếu, hoặc mã quyền
không còn trong danh mục — trang chi tiết vẫn cảnh báo người mua thay vì hiển thị như một sản
phẩm vô hại.

**Why this priority**: Đây là nguyên tắc an toàn của tính năng, nhưng là ca hiếm: toàn bộ 8 sản
phẩm công khai hiện tại đều có dữ liệu đầy đủ. Ưu tiên sau hai luồng chính, nhưng không được bỏ.

**Independent Test**: Dựng một bản phát hành thiếu dữ liệu quyền và một bản chứa mã quyền lạ,
kiểm tra cả hai đều ra cảnh báo.

**Acceptance Scenarios**:

1. **Given** một bản phát hành không có dữ liệu quyền, **When** người mua xem trang chi tiết,
   **Then** cờ "không xác định được quyền" bật, danh sách quyền rỗng, và trang vẫn cảnh báo.
2. **Given** một bản phát hành cần một mã quyền không còn trong danh mục, **When** người mua xem
   trang chi tiết, **Then** mã đó vẫn xuất hiện trong danh sách và được coi là nhạy cảm.

---

### Edge Cases

- **Mã quyền bị xoá mềm khỏi danh mục**: quyền vẫn phải xuất hiện (coi như nhạy cảm), không được
  biến mất khỏi danh sách.
- **Quản trị viên đổi cờ nhạy cảm của một quyền đang được dùng**: sản phẩm đã phát hành từ lâu
  đổi trạng thái cảnh báo theo, ngay lần xem kế tiếp. Đây là hành vi mong muốn cho một cảnh báo
  an toàn, không phải tác dụng phụ.
- **Hai nguồn dữ liệu trong cơ sở dữ liệu lệch nhau**: đã quan sát thấy trên production (xem
  mục Rủi ro đã biết). Tính năng đọc đúng một nguồn đã chốt, không tự hoà giải.
- **Mô tả quyền đang là tiếng Anh, viết cho lập trình viên**: ví dụ "Allows a workflow to send
  interaction commands to an Android device." Hệ thống vẫn trả nguyên văn; phía hiển thị chịu
  trách nhiệm chuyển ngữ. Đây là hạn chế đã biết và được chấp nhận, không phải lỗi.
- **Sản phẩm không đủ điều kiện công khai** (lưu trữ, bản phát hành bị tắt, nhà phát hành ngưng
  hoạt động): trang chi tiết vốn đã không trả về, tính năng này không mở thêm cửa nào.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Trang chi tiết sản phẩm công khai PHẢI trả về danh sách quyền mà **bản phát hành
  hiện tại** của sản phẩm cần. Mỗi mục gồm: mã quyền, tên hiển thị, mô tả, và cờ nhạy cảm.
- **FR-002**: Danh sách quyền PHẢI lấy từ **bản dựng biên dịch của bản phát hành đang hiển thị**
  — đúng danh sách được ghi vào gói cài đặt giao cho launcher — chứ không phải từ bản đông cứng
  lúc tạo revision, và không phải từ trạng thái hiện tại của các bước trong workflow.
- **FR-003**: Tên, mô tả và cờ nhạy cảm PHẢI đọc từ danh mục quyền ở thời điểm xem, không đông
  cứng theo bản phát hành. Đổi cờ trong danh mục PHẢI có hiệu lực với mọi sản phẩm đã phát hành.
- **FR-003a**: Tên và mô tả PHẢI trả về **nguyên văn** như danh mục đang lưu. Hệ thống KHÔNG dịch,
  KHÔNG viết lại, KHÔNG thay bằng văn bản khác. Việc chuyển ngữ cho người mua đọc thuộc về phía
  hiển thị.
- **FR-004**: Thứ tự các mục trong danh sách PHẢI ổn định giữa các lần gọi cho cùng một bản phát
  hành.
- **FR-005**: Khi một mã quyền không tìm được mục tương ứng trong danh mục (kể cả đã xoá mềm),
  hệ thống PHẢI vẫn trả mã đó ra, đánh dấu **là nhạy cảm**, và không được lặng lẽ loại bỏ.
- **FR-006**: Khi bản phát hành hiện tại không có dữ liệu quyền đọc được, hệ thống PHẢI biểu thị
  trạng thái "không xác định được quyền" bằng **một trường cờ riêng, tách khỏi danh sách quyền**.
  Không được trả về danh sách rỗng khiến sản phẩm trông như không cần quyền nào.
- **FR-006a**: Phía hiển thị PHẢI phân biệt được ba trạng thái chỉ bằng phản hồi: *không cần quyền
  nào* (danh sách rỗng, cờ tắt), *có quyền* (danh sách có mục, cờ tắt), và *không xác định được*
  (cờ bật). Trạng thái thứ ba PHẢI dẫn tới cảnh báo giống như khi có quyền nhạy cảm.
- **FR-007**: Trang danh sách sản phẩm công khai PHẢI giữ nguyên, không thêm trường mới và không
  tăng chi phí truy vấn.
- **FR-008**: Tính năng KHÔNG thêm route mới, nên KHÔNG phát sinh permission mới và không cần
  seed quyền (Nguyên tắc II của constitution).
- **FR-009**: Trang chi tiết PHẢI giữ nguyên tính công khai — không yêu cầu đăng nhập, không
  yêu cầu đã mua sản phẩm.
- **FR-010**: Phản hồi KHÔNG được lộ thêm bất cứ chi tiết nội bộ nào của workflow ngoài bốn
  trường ở FR-001 — không tên bước, không cấu trúc luồng, không tham số cấu hình.
- **FR-011**: Tính năng KHÔNG thay đổi lược đồ cơ sở dữ liệu và KHÔNG cần migration.

### Key Entities

- **Quyền (Capability)**: một khả năng mà workflow cần trên máy người dùng. Có mã định danh,
  tên hiển thị, mô tả cho người không chuyên đọc, và cờ cho biết có nhạy cảm hay không. Danh mục
  này do hệ thống quản lý, nhà phát hành không tự thêm.
- **Bản phát hành hiện tại (Current Release)**: bản đang được bán của một sản phẩm. Mỗi bản phát
  hành gắn với đúng một bản dựng workflow đã duyệt, và chính bản dựng đó quy định sản phẩm cần
  những quyền nào.
- **Bản dựng workflow (Compiled Build)**: kết quả biên dịch của workflow đã được duyệt, trong đó
  có danh sách quyền. Đây là thứ được đóng gói và giao cho launcher.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Trên dữ liệu công khai hiện tại, **8/8** sản phẩm hiện cảnh báo, không sót sản phẩm
  nào có quyền nhạy cảm.
- **SC-002**: Người mua biết được sản phẩm cần quyền gì **trước khi** trả tiền, chỉ bằng cách đọc
  trang chi tiết, không cần cài launcher hay liên hệ nhà phát hành.
- **SC-003**: Danh sách quyền hiển thị khớp **100%** với danh sách quyền trong gói cài đặt của
  cùng bản phát hành, kiểm bằng cách đối chiếu trực tiếp hai nguồn.
- **SC-004**: Trang chi tiết **không phát sinh thêm lượt truy vấn nào** so với hiện tại, và không
  có truy vấn phụ tăng theo số lượng quyền.
- **SC-005**: Một bản phát hành thiếu dữ liệu quyền **không bao giờ** hiển thị như sản phẩm không
  cần quyền nào.

## Assumptions

- Phía hiển thị (frontend) quyết định câu chữ và hình thức cảnh báo. Phần việc ở đây chỉ là cung
  cấp đủ dữ liệu để phía đó tự kết luận "có cảnh báo hay không"; hệ thống không trả về sẵn một cờ
  `hasWarning`, vì trang chi tiết dù sao cũng phải liệt kê từng quyền.
- Cờ nhạy cảm của từng quyền là đúng như danh mục đang ghi. Tính năng này **không** xem xét lại,
  không thêm, không sửa quyền nào trong danh mục.
- Chấp nhận việc hiện tại mọi sản phẩm công khai đều cảnh báo, vì cả hai quyền trong danh mục đều
  nhạy cảm. Tính chọn lọc sẽ đến từ việc mở rộng danh mục, không phải từ tính năng này.
- Dữ liệu quyền đã có sẵn trong cơ sở dữ liệu cho cả 8 sản phẩm công khai; không cần thu thập,
  không cần đồng bộ lại, không cần phát hành lại sản phẩm nào.
- Phía hiển thị tự chuyển ngữ tên và mô tả quyền sang tiếng Việt, và tự cập nhật khi danh mục có
  thêm quyền mới. Hệ thống chỉ cấp nguyên văn.
- Nghiệm thu trên môi trường phát triển dựa trên dữ liệu chèn trực tiếp, vì môi trường đó chưa có
  bản phát hành nào. Tính năng chỉ đọc nên dữ liệu tổng hợp đủ để chứng minh hành vi; bốn ca bắt
  buộc phủ: một quyền, nhiều quyền, không quyền, và thiếu dữ liệu quyền.

## Rủi ro đã biết

**Hai nguồn dữ liệu quyền lệch nhau trên production.** Sản phẩm `Facebook auto comment`
(`3922e091-aef8-40ca-8eba-04c8d49eb1f6`, duyệt và phát hành 2026-11-22) có bản dựng ghi **2**
quyền trong khi bản đông cứng lúc tạo revision chỉ ghi **1**, dù hệ thống có sẵn một chốt chặn từ
chối submission khi hai nguồn lệch nhau. 8 sản phẩm còn lại khớp nhau. **Nguyên nhân chưa xác
định** — đã loại trừ giả thuyết hai đường nạp danh mục lọc dữ liệu khác nhau.

Ảnh hưởng tới tính năng này: với sản phẩm đó, **có cảnh báo hay không thì giống nhau** ở cả hai
nguồn (cả hai quyền đều nhạy cảm), nhưng **số quyền hiển thị khác nhau — 2 hay 1**. Đây chính là
lý do việc chọn nguồn đọc được nâng lên thành một quyết định được ghi lại, chứ không phải chi tiết
kỹ thuật. Việc truy nguyên lệch này nằm ngoài phạm vi, cần một lần điều tra riêng.

## Out of Scope

- Hiển thị cảnh báo hoặc huy hiệu trên **trang danh sách** sản phẩm.
- Thay đổi danh mục quyền: thêm quyền mới, sửa mô tả, hay xem lại cờ nhạy cảm của hai quyền hiện có.
- Việt hoá tên và mô tả quyền, dù ở danh mục hay ở tầng trả về.
- Màn hình quản lý của nhà phát hành và màn hình duyệt của quản trị viên (nơi đã có sẵn danh sách
  mã quyền ở dạng thô).
- Truy nguyên và khắc phục ca lệch dữ liệu nêu ở mục Rủi ro đã biết.
- Chặn mua hàng, buộc xác nhận, hay bất kỳ thay đổi nào trong luồng thanh toán dựa trên quyền nhạy cảm.
