# Feature Specification: Tách ví mua hàng và ví bán hàng

**Feature Branch**: `feat/wallet-split` (tách từ `staging`)

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Tách ví người dùng thành ví mua hàng và ví bán hàng (wallet split)"

---

## Bối cảnh

Mỗi người dùng hiện chỉ có **một** túi tiền. Tiền nạp vào để mua hàng và tiền kiếm được từ
bán hàng nằm chung đúng một con số. Hai hệ quả, cả hai đều đã thành thật trên production:

**1. Tiền nạp vào rút ra được thành tiền mặt.** Nạp 1.000.000đ, không mua gì, tạo đơn rút
tiền — và công ty chuyển khoản thật ra ngân hàng. Không có gì trong hệ thống phân biệt được
đồng tiền đó đến từ nạp hay từ bán hàng, vì chúng cộng vào cùng một ô. Đó là biến sàn giao
dịch thành nơi chuyển tiền.

**2. Không trả lời được "nhà phát hành này còn rút được bao nhiêu".** Số dư của họ là tổng
của những thứ khác bản chất: tiền họ tự nạp để mua đồ, tiền quản trị viên cộng bù, và tiền
họ thật sự kiếm được. Báo cáo thu nhập đọc ra một con số, ví đọc ra một con số khác.

### Một con số nhắc lại vì sao chuyện này không trừu tượng

| | |
|---|---|
| Tiền mặt thật đã vào hệ thống từ trước tới nay | **36.000đ** |
| Tiền tự phát hành để thử nghiệm | **15.994.000đ** |

Gần như toàn bộ số dư đang nằm trong ví người dùng chưa từng có tiền thật đi vào. Chừng nào
còn một ví duy nhất, **mọi đồng trong đó đều là đồng rút ra được**.

### Vì sao là lúc này

Đường rút tiền (spec 012 và 013) đã lên production ngày 2026-11-27. Cửa ra ngân hàng đã mở.
Việc phân biệt đồng nào rút được không còn là chuyện thiết kế cho tương lai.

---

## Clarifications

### Session 2026-12-08

Bảy quyết định do chủ repo chốt trực tiếp trong phiên thiết kế:

1. **Ví bán hàng tiêu được.** Khi mua hàng, trừ ví mua hàng trước; thiếu thì trừ tiếp phần
   còn lại sang ví bán hàng. Chốt chặn "không đủ tiền" so với **tổng hai ví**.
2. **Quản trị viên cộng tiền chỉ vào ví mua hàng.** Hệ quả đã chấp nhận: nếu sàn nợ một nhà
   phát hành khoản tiền *rút được*, hiện chưa có đường trả — khi gặp ca thật sẽ làm riêng.
3. **Không làm hoàn tiền.** Trạng thái đơn hàng giữ nguyên một giá trị duy nhất. Lần thứ hai
   quyết định này được chốt (lần đầu 2026-11-24).
4. **API hồ sơ giữ nguyên tên trường số dư hiện có**, nay mang nghĩa ví mua hàng, và **thêm**
   một trường mới cho ví bán hàng.
5. ~~**Chuyển dữ liệu cũ tự động, chuyển tối đa có thể.**~~ **ĐẢO NGÀY 2026-12-09** — xem
   phiên dưới. Không còn chuyển gì cả: số dư cũ ở nguyên ví mua hàng.
6. **Không deploy khi còn đơn rút tiền chưa xử xong.** Tiền của các đơn đó đã bị trừ khỏi ví
   cũ; nếu bị từ chối sau khi tách ví thì sẽ hoàn vào ví bán hàng, tức là sai chỗ.
7. ~~**Nhà phát hành đang bị khoá không tạo được đơn rút tiền** — luồng rút tiền hiện không
   kiểm trạng thái này.~~ **SAI, ĐÍNH CHÍNH 2026-12-09**: hành vi này **đã có sẵn từ trước**.
   `assertActivePublisher()` (`publisher-access.policy.ts:25`) ném `PublisherBlockedException`
   và được gọi ngay đầu đường tạo đơn. Tiền đề của quyết định này là một lần tra cứu hụt của
   tôi. Spec 014 **không thêm gì** ở đây; đoạn code đã viết là code chết và đã gỡ.

### Session 2026-12-09

- Q: Khi quá trình chuyển đổi dời tiền từ ví mua hàng sang ví bán hàng của một người, hệ thống
  có cần ghi lại việc dời đó vào sổ cái như mọi lần tiền đổi chỗ khác không?
  → A: Có — ghi một cặp bút toán chuyển khoản hai chân. **Câu trả lời này không còn áp dụng**
  sau câu hỏi kế tiếp: không còn lần dời tiền nào để mà ghi.
- Q: Với dữ liệu hiện tại, xử lý số dư cũ theo cách nào? (FR-035 → FR-039)
  → A: **Không chuyển gì cả.** Toàn bộ số dư hiện có ở nguyên ví mua hàng, ví bán hàng của mọi
  người khởi tạo bằng 0. Lý do: dữ liệu giai đoạn này gần như toàn bộ là dữ liệu thử; phần tiền
  bán hàng thật chỉ khoảng 13.400đ của 3 đơn ngày 2026-11-27. **Hệ quả đã chấp nhận**: khoản đó
  thành không rút được vĩnh viễn, và vì quản trị viên chỉ cộng được vào ví mua hàng (quyết định
  2) nên không có đường sửa trong hệ thống.
- Q: Khi người dùng xem lịch sử ví của mình, họ có lọc được để chỉ xem biến động của một ví
  không? (FR-029)
  → A: Có — một danh sách chung, mỗi dòng ghi rõ ví nào, kèm bộ lọc theo ví không bắt buộc.
  Phân trang tính trên tập đã lọc.
- Q: Báo cáo thu nhập (tổng tích luỹ) và số dư ví bán hàng (số dư hiện tại) là hai con số khác
  nhau — xử lý sự khác nhau đó thế nào? (FR-034)
  → A: Chỉ sửa câu chữ, không thêm gì vào API. Lưu ý đã nêu và chủ repo đã cân nhắc: khoảng
  cách này **không chỉ** do dữ liệu cũ — báo cáo là tổng tích luỹ nên vẫn lệch sau khi reset
  dữ liệu, ngay lần đầu có người rút tiền hoặc tiêu từ ví bán hàng.
- Q: Trường mới trong API hồ sơ nên đặt tên theo nguồn gốc của tiền hay theo thứ làm được với
  nó? (FR-032)
  → A: Theo nguồn gốc — `earningBalance`. Tên đó đúng bất kể quy tắc rút tiền đổi thế nào, và
  khớp với loại bút toán `EARNING` cùng module `publisher-earning` đang có.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Nhà phát hành chỉ rút được phần mình kiếm được (Priority: P1)

Một người vừa nạp tiền để mua sản phẩm, vừa bán được hàng. Khi họ mở trang rút tiền, con số
rút được **chỉ là phần kiếm từ bán hàng**. Phần họ tự nạp không nằm trong đó và không có cách
nào đưa nó ra ngân hàng.

**Why this priority**: đây là toàn bộ lý do spec này tồn tại. Không có nó, cửa rút tiền đang
mở vẫn là cửa rút tiền nạp.

**Independent Test**: nạp 500.000đ cho một tài khoản nhà phát hành chưa bán được gì, rồi tạo
đơn rút — phải bị từ chối vì không đủ tiền rút được, dù số dư hiển thị là 500.000đ.

**Acceptance Scenarios**:

1. **Given** một nhà phát hành có 500.000đ tiền nạp và 0đ tiền bán hàng,
   **When** họ tạo đơn rút 100.000đ,
   **Then** hệ thống từ chối vì ví bán hàng không đủ, và **không có đồng nào bị trừ**.

2. **Given** một nhà phát hành có 500.000đ tiền nạp và 300.000đ tiền bán hàng,
   **When** họ tạo đơn rút 300.000đ,
   **Then** đơn được tạo, ví bán hàng còn 0đ, **ví mua hàng vẫn nguyên 500.000đ**.

3. **Given** đơn rút 300.000đ ở trên bị quản trị viên từ chối,
   **When** tiền được hoàn,
   **Then** nó quay về **ví bán hàng**, không phải ví mua hàng.

4. **Given** nhà phát hành tự huỷ đơn rút của mình,
   **Then** tiền cũng quay về ví bán hàng.

5. **Given** số tiền rút tối thiểu đang được cấu hình,
   **When** nhà phát hành tạo đơn,
   **Then** ngưỡng đó vẫn áp dụng y như trước, chỉ đổi nguồn tiền được kiểm.

---

### User Story 2 — Người mua tiêu tiền từ cả hai ví (Priority: P1)

Một nhà phát hành có ít tiền nạp nhưng nhiều tiền bán hàng muốn mua sản phẩm của người khác.
Hệ thống trừ hết ví mua hàng trước, rồi lấy tiếp phần thiếu từ ví bán hàng. Họ không phải
thao tác gì thêm.

**Why this priority**: nếu thiếu, việc tách ví biến thành một hạn chế vô lý — tiền có đó mà
không tiêu được. Phải đi cùng US1 mới thành một mô hình dùng được.

**Independent Test**: tài khoản có 30.000đ ví mua và 100.000đ ví bán, mua sản phẩm giá
50.000đ — ví mua về 0, ví bán còn 80.000đ.

**Acceptance Scenarios**:

1. **Given** ví mua 30.000đ và ví bán 100.000đ,
   **When** mua một sản phẩm giá 50.000đ,
   **Then** mua thành công, ví mua còn 0đ, ví bán còn 80.000đ.

2. **Given** ví mua 100.000đ và ví bán 100.000đ,
   **When** mua một sản phẩm giá 50.000đ,
   **Then** chỉ ví mua bị trừ, còn 50.000đ; **ví bán không đổi**.

3. **Given** ví mua 10.000đ và ví bán 10.000đ,
   **When** mua một sản phẩm giá 50.000đ,
   **Then** hệ thống từ chối vì không đủ tiền, và **không ví nào bị trừ**.

4. **Given** ví mua 0đ và ví bán 50.000đ,
   **When** mua một sản phẩm giá 50.000đ,
   **Then** mua thành công và chỉ ví bán bị trừ.

5. **Given** một đơn hàng đã trừ cả hai ví,
   **When** người mua xem lịch sử ví,
   **Then** thấy **hai dòng** cho đơn đó, mỗi dòng ghi rõ trừ từ ví nào và số dư ví đó còn
   lại bao nhiêu.

6. **Given** cùng một yêu cầu mua được gửi lại (lặp),
   **Then** không ví nào bị trừ lần thứ hai và không dòng lịch sử nào bị nhân đôi.

---

### User Story 3 — Người dùng nhìn thấy hai số dư tách bạch (Priority: P2)

Người dùng mở hồ sơ và thấy hai con số có nhãn rõ ràng: tiền dùng để mua, và tiền kiếm được
có thể rút. Nhà phát hành không còn phải tự đoán mình rút được bao nhiêu.

**Why this priority**: mô hình đúng mà không nhìn thấy thì người dùng vẫn hiểu sai. Nhưng tiền
vẫn an toàn nếu màn hình chậm một nhịp, nên xếp sau hai story trên.

**Independent Test**: gọi API hồ sơ của một tài khoản có cả hai loại tiền, kiểm hai trường trả
về đúng bằng hai ví trong dữ liệu.

**Acceptance Scenarios**:

1. **Given** một người dùng có 500.000đ tiền nạp và 300.000đ tiền bán hàng,
   **When** xem hồ sơ,
   **Then** trường số dư cũ trả về 500.000đ và trường mới trả về 300.000đ.

2. **Given** một người dùng chưa từng bán được gì,
   **When** xem hồ sơ,
   **Then** trường ví bán hàng trả về 0 — không phải lỗi, không phải rỗng.

3. **Given** một người dùng xem lịch sử ví,
   **Then** mỗi dòng nói rõ nó thuộc ví nào.

4. **Given** một người dùng có biến động ở cả hai ví,
   **When** họ lọc lịch sử theo ví bán hàng,
   **Then** chỉ thấy các dòng thuộc ví bán hàng, và số trang tính trên đúng tập đã lọc.

---

### User Story 4 — Lên mô hình hai ví mà không ai mất tiền (Priority: P2)

Người vận hành đưa mô hình hai ví lên hệ thống đang chạy. Không ai bị dời một đồng nào: số dư
mọi người đang có ở nguyên chỗ cũ, giờ mang tên ví mua hàng, và mọi người có thêm một ví bán
hàng rỗng.

**Why this priority**: đây là lúc duy nhất toàn bộ tiền của hệ thống đi qua một thao tác. Nó
phải là thao tác **không dời tiền** thì mới không thể làm sai.

**Independent Test**: ghi lại số dư của mọi tài khoản trước khi chạy, chạy, rồi đối chiếu từng
tài khoản — phải trùng khít, và mọi ví bán hàng phải bằng 0.

**Acceptance Scenarios**:

1. **Given** một người đang có 500.000đ,
   **When** lên mô hình hai ví,
   **Then** ví mua hàng của họ là 500.000đ và ví bán hàng là 0đ.

2. **Given** một người đã bán được hàng trước đây,
   **When** lên mô hình hai ví,
   **Then** số dư của họ **vẫn ở nguyên ví mua hàng** — phần kiếm được trước đây không được
   dời sang ví bán hàng.

3. **Given** toàn bộ số dư trong hệ thống trước khi chạy,
   **When** chạy xong,
   **Then** tổng đó **không đổi một đồng nào**, và **không bút toán sổ cái nào được sinh ra**.

4. **Given** đã chạy một lần,
   **When** chạy lại,
   **Then** không có gì thay đổi.

5. **Given** còn một đơn rút tiền đang chờ duyệt,
   **When** người vận hành chạy,
   **Then** quá trình **dừng lại** và nói rõ còn bao nhiêu đơn — vì tiền của đơn đó đã trừ khỏi
   ví cũ, nếu bị từ chối sau khi tách ví thì sẽ hoàn vào ví bán hàng, tức là biến tiền nạp
   thành tiền rút được.

---

### User Story 5 — Nhà phát hành bị khoá không rút được tiền (Priority: P3)

> **ĐÍNH CHÍNH 2026-12-09**: story này được viết dựa trên một tiền đề SAI — rằng luồng rút tiền
> chưa kiểm trạng thái khoá. Thực tế `assertActivePublisher()` đã kiểm từ trước. Spec 014
> **không thêm hành vi nào** ở đây. Giữ story lại làm bất biến phải bảo vệ, không phải việc
> phải làm.

Một nhà phát hành bị khoá vì vi phạm. Họ không tạo được đơn rút tiền mới. Những đơn đã nằm
trong hàng chờ trước đó vẫn được quản trị viên xử lý bình thường.

**Independent Test**: khoá một tài khoản nhà phát hành có tiền trong ví bán hàng, thử tạo đơn
rút — phải bị từ chối với lý do rõ ràng.

**Acceptance Scenarios**:

1. **Given** một nhà phát hành đang bị khoá và còn 300.000đ trong ví bán hàng,
   **When** họ tạo đơn rút tiền,
   **Then** hệ thống từ chối kèm lý do tài khoản bị khoá, và **không đồng nào bị trừ**.

2. **Given** một nhà phát hành đã tạo đơn rút rồi mới bị khoá,
   **When** quản trị viên duyệt hoặc từ chối đơn đó,
   **Then** vẫn xử lý được bình thường.

---

### Edge Cases

- **Mua hàng đúng bằng tổng hai ví**: thành công, cả hai ví về 0.
- **Mua hàng thiếu đúng 1 đồng so với tổng hai ví**: bị từ chối, **không ví nào bị trừ** — thất
  bại không được để lại nửa giao dịch.
- **Ví mua hàng vừa đủ, không cần chạm ví bán**: chỉ sinh **một** dòng lịch sử, không sinh dòng
  rỗng cho ví bán.
- **Sản phẩm giá 0đ**: không sinh dòng lịch sử nào, như hiện tại.
- **Mua hàng và tạo đơn rút tiền cùng lúc trên cùng một tài khoản**: đúng một thao tác thành
  công hoặc cả hai thành công theo thứ tự, không bao giờ tiêu quá số tiền có.
- **Hai yêu cầu mua cùng lúc với tổng vượt quá hai ví**: không bao giờ để ví nào âm.
- **Nhà phát hành bán được hàng trong lúc chính họ đang mua**: tiền bán vào ví bán, không nhập
  nhằng với luồng trừ tiền đang chạy.
- **Lên mô hình hai ví trên hệ thống đã có người bán được hàng**: số dư của họ vẫn ở nguyên ví
  mua hàng; phần kiếm được trước đây không được dời sang ví bán hàng và không rút được.
- **Deploy khi còn đơn rút tiền chờ duyệt hoặc đã duyệt chưa chi**: quá trình **phải dừng lại**
  và nói rõ còn bao nhiêu đơn, thay vì chạy tiếp rồi để tiền hoàn sai ví.
- **Quản trị viên cộng tiền cho một nhà phát hành**: tiền vào ví mua hàng, **không** làm tăng số
  rút được.

---

## Requirements *(mandatory)*

### Functional Requirements

#### Mô hình hai ví

- **FR-001**: Mỗi người dùng PHẢI có hai ví tách biệt: **ví mua hàng** và **ví bán hàng**.
- **FR-002**: Ví mua hàng CHỈ nhận tiền từ nạp tiền và từ thao tác cộng tiền của quản trị viên.
- **FR-003**: Ví bán hàng CHỈ nhận tiền từ việc bán được hàng, và từ việc hoàn lại một đơn rút
  tiền bị từ chối hoặc bị huỷ.
- **FR-004**: Cả hai ví PHẢI tiêu được khi mua sản phẩm.
- **FR-005**: CHỈ ví bán hàng được dùng để tạo đơn rút tiền. Không có đường nào đưa tiền từ ví
  mua hàng ra ngoài hệ thống.
- **FR-006**: Không ví nào được phép âm, ở mọi đường ghi, kể cả khi hai thao tác chạy đồng thời.

#### Mua hàng

- **FR-007**: Khi mua, hệ thống PHẢI trừ ví mua hàng trước, phần còn thiếu mới trừ sang ví bán
  hàng.
- **FR-008**: Chốt chặn "không đủ tiền" PHẢI so với **tổng** hai ví.
- **FR-009**: Một lần mua thất bại vì thiếu tiền PHẢI không để lại thay đổi nào ở cả hai ví.
- **FR-010**: Một lần mua chạm hai ví PHẢI sinh **hai** dòng lịch sử, mỗi dòng ghi rõ ví nào và
  số dư của chính ví đó sau thao tác.
- **FR-011**: Một lần mua chỉ chạm một ví PHẢI sinh đúng **một** dòng lịch sử.
- **FR-012**: Gửi lại cùng một yêu cầu mua PHẢI không trừ tiền lần hai và không nhân đôi dòng
  lịch sử nào, kể cả khi đơn đó đã chạm hai ví.
- **FR-013**: Tiền người bán nhận được từ mỗi đơn PHẢI vào **ví bán hàng** của họ.
- **FR-014**: Phần hoa hồng của sàn PHẢI giữ nguyên cách ghi nhận như hiện tại, không bị ảnh
  hưởng bởi việc người mua trả từ ví nào.

#### Rút tiền

- **FR-015**: Tạo đơn rút tiền PHẢI trừ từ ví bán hàng.
- **FR-016**: Ngưỡng rút tối thiểu PHẢI kiểm trên ví bán hàng.
- **FR-017**: Đơn rút bị quản trị viên từ chối PHẢI hoàn tiền về ví bán hàng.
- **FR-018**: Đơn rút do người tạo tự huỷ PHẢI hoàn tiền về ví bán hàng.
- **FR-019**: Nhà phát hành đang bị khoá PHẢI không tạo được đơn rút tiền, và PHẢI nhận được lý
  do cụ thể chứ không phải lỗi chung chung. **Đã đúng từ trước spec này** — không phải việc cần
  làm, chỉ là bất biến cần giữ. Giữ lại ở đây vì nó là một bất biến về tiền và có ca kiểm e2e
  bảo vệ.
- **FR-020**: Việc khoá tài khoản PHẢI không chặn quản trị viên xử lý những đơn đã tạo từ trước.
- **FR-021**: Con số "số dư sau thao tác" mà các API rút tiền trả về PHẢI nói rõ đó là số dư ví
  bán hàng, không để người đọc hiểu nhầm là số dư chung.

#### Sổ cái

- **FR-022**: Mỗi dòng sổ cái thuộc về một người dùng PHẢI ghi rõ nó chạm **ví nào**.
- **FR-023**: Thông tin "thuộc ví nào" PHẢI được lưu tường minh, KHÔNG được suy ra từ loại biến
  động — mọi dòng "bán được hàng" ghi **trước** khi tách ví đều thuộc ví mua hàng, nên loại
  biến động không còn xác định được ví.
- **FR-024**: Dòng sổ cái thuộc tài khoản của sàn PHẢI không mang thông tin ví người dùng.
- **FR-025**: Hệ thống PHẢI tiếp tục chặn việc ghi trùng bút toán cho cùng một đơn hàng ở cùng
  một ví, kể cả khi một đơn hợp lệ sinh hai dòng cùng loại ở hai ví khác nhau.
- **FR-026**: Hệ thống PHẢI tiếp tục chặn việc ghi trùng bút toán hoa hồng của sàn cho cùng một
  đơn hàng. Việc cho phép hai dòng mua hàng trên một đơn KHÔNG được làm yếu ràng buộc này.
- **FR-027**: Tầng dữ liệu PHẢI từ chối mọi tổ hợp (loại biến động, chiều tiền, ví) không nằm
  trong bảng tổ hợp hợp lệ — cụ thể: tiền nạp và tiền quản trị viên cộng chỉ vào ví mua hàng;
  tiền bán hàng, rút tiền và hoàn rút tiền chỉ ở ví bán hàng; mua hàng hợp lệ ở **cả hai** ví.
- **FR-028**: Thao tác cộng tiền của quản trị viên PHẢI không có cách nào cộng vào ví bán hàng.
- **FR-029**: Lịch sử ví của người dùng PHẢI trả về **một danh sách chung** cho cả hai ví, mỗi
  dòng ghi rõ thuộc ví nào, kèm một **bộ lọc theo ví không bắt buộc** — bỏ trống thì trả biến
  động của cả hai ví. Phân trang PHẢI tính trên tập đã lọc, không phải lọc sau khi phân trang.
- **FR-030**: Mỗi dòng sổ cái PHẢI tiếp tục ghi số dư của chính ví mà nó chạm, ngay sau thao tác.

#### Hiển thị

- **FR-031**: API hồ sơ PHẢI giữ nguyên tên trường số dư hiện có, nay mang nghĩa ví mua hàng.
- **FR-032**: API hồ sơ PHẢI thêm một trường mới cho ví bán hàng, đặt tên theo **nguồn gốc**
  của tiền (`earningBalance`) chứ không theo thứ làm được với nó — "rút được" sẽ thành sai ngay
  khi tài khoản bị khoá (FR-019) hoặc chưa đạt ngưỡng rút tối thiểu (FR-016).
- **FR-033**: Người dùng chưa từng bán hàng PHẢI thấy ví bán hàng bằng 0, không phải lỗi.
- **FR-034**: Báo cáo thu nhập của nhà phát hành PHẢI tiếp tục chạy đúng. Con số trong báo cáo
  là **tổng tích luỹ từ trước tới nay** (cộng dồn mọi đơn đã bán, không bao giờ giảm), còn ví
  bán hàng là **số dư hiện tại**. Hai con số đo hai thứ khác nhau và **KHÔNG** yêu cầu phải
  khớp nhau. Không thêm gì vào API báo cáo trong phạm vi spec này.

#### Lên mô hình hai ví và deploy

- **FR-035**: Khi lên mô hình hai ví, toàn bộ số dư hiện có của mỗi người PHẢI ở nguyên **ví mua
  hàng**. Không dựng lại, không tính toán, không dời.
- **FR-036**: Ví bán hàng của **mọi** người dùng PHẢI khởi tạo bằng 0, kể cả người đã bán được
  hàng trước đó.
- **FR-037**: Quá trình lên mô hình PHẢI không dời một đồng nào giữa hai ví và PHẢI không sinh
  bút toán sổ cái nào.
- **FR-038**: Tổng số tiền trong toàn hệ thống trước và sau PHẢI bằng nhau tuyệt đối.
- **FR-039**: Chạy lại quá trình này PHẢI không làm thay đổi gì.
- **FR-040**: Quá trình PHẢI **tự dừng lại** nếu còn bất kỳ đơn rút tiền nào đang chờ duyệt hoặc
  đã duyệt mà chưa chi, và PHẢI nói rõ còn bao nhiêu đơn. Lý do: tiền của những đơn đó đã bị trừ
  khỏi ví cũ, nếu bị từ chối sau khi tách ví thì sẽ hoàn vào ví bán hàng — tức là biến tiền nạp
  thành tiền rút được, đúng cái lỗ spec này sinh ra để bịt.
- **FR-041**: Người vận hành PHẢI xử lý hết đơn rút tiền đang treo **trước** khi deploy; đây là
  một bước bắt buộc trong quy trình deploy, không phải khuyến nghị.
- **FR-042**: Phía giao diện PHẢI được cập nhật. **Đã soi repo `a2matex-marketplace-fe` ngày
  2026-12-09 và sửa xong**; dưới đây là thực tế đo được, khác với bản đầu của mục này:
  - **(a) Hiển thị số dư — ĐÚNG là vỡ ngầm.** 5 nơi đọc `user.balance` làm "số dư của bạn"
    (Header, ProfilePage, ProductDetailPage, PricingPanel, PurchaseConfirmationDialog). Sau khi
    tách ví chúng chỉ còn hiện ví mua hàng → nhà phát hành thấy hụt, không báo lỗi gì.
  - **(b) Đổi tên trường ở API rút tiền — KHÔNG vỡ gì.** Bản đầu nói đây là "phá lộ"; sai.
    Giao diện **chưa bao giờ đọc** `balanceAfter`, grep ra 0 chỗ.
  - **(c) Giao diện KHÔNG tự so tiền.** Nó gửi lệnh mua rồi xử `Error.InsufficientBalance` từ
    server (`usePurchase.js:172`). Lo ngại "chặn nhầm người đủ tiền" là **không có thật**.
  - **(d) PHÁT SINH — thứ tự deploy bị ràng buộc.** Trang sổ cái quản trị viên dùng hợp đồng
    **chặt**: `requiredNullable` đòi key `userWallet` phải **có mặt**. Vì vậy **backend phải
    lên trước giao diện**; lên ngược là trang sổ cái vỡ.

#### Đối soát

- **FR-043**: Phép đối soát "số dư khớp với lịch sử" PHẢI tính theo **từng ví**.
- **FR-044**: Đẳng thức dòng tiền toàn hệ thống PHẢI được mở rộng để tính cả hai ví người dùng
  bên cạnh tài khoản của sàn.
- **FR-045**: Sau khi lên mô hình hai ví, mọi phép đối soát hiện có PHẢI chạy lại và không báo
  bất thường nào.

### Key Entities

- **Ví mua hàng**: túi tiền tiêu được nhưng không rút được của một người dùng. Nguồn vào: nạp
  tiền, quản trị viên cộng tiền. Nguồn ra: mua hàng.
- **Ví bán hàng**: túi tiền tiêu được **và** rút được của một người dùng. Nguồn vào: bán được
  hàng, hoàn lại đơn rút bị từ chối hoặc huỷ. Nguồn ra: mua hàng, rút tiền.
- **Dòng sổ cái**: một lần biến động tiền. Nay mang thêm thông tin **thuộc ví nào** khi nó thuộc
  về một người dùng; để trống khi nó thuộc tài khoản của sàn.
- **Đơn hàng**: nay có thể ứng với **hai** dòng trừ tiền của người mua thay vì một.
- **Đơn rút tiền**: không đổi về hình dạng; chỉ đổi ví mà nó trừ và hoàn.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% số tiền nạp vào hệ thống không có đường nào ra ngân hàng — kiểm bằng cách
  thử tạo đơn rút từ một tài khoản chỉ có tiền nạp, ở mọi số tiền.
- **SC-002**: Với mọi người dùng, ví mua hàng sau khi lên mô hình bằng đúng số dư trước đó và
  ví bán hàng bằng 0 — không sai một đồng, không có ngoại lệ nào.
- **SC-003**: Tổng tiền toàn hệ thống trước và sau khi lên mô hình bằng nhau tuyệt đối.
- **SC-004**: Mọi phép đối soát hiện có chạy sạch sau khi lên mô hình, không dòng bất thường nào.
- **SC-005**: Nhà phát hành nhìn vào trang rút tiền biết ngay rút được bao nhiêu, không phải
  tự trừ nhẩm giữa hai con số.
- **SC-006**: Mua hàng chạm hai ví và mua hàng chạm một ví đều cho kết quả đúng ở 100% ca thử,
  bao gồm cả ca gửi lại yêu cầu và ca chạy đồng thời.
- **SC-007**: Không có ca thử nào làm ví âm, kể cả khi ép chạy đồng thời.

---

## Assumptions

- Ví bán hàng tồn tại cho **mọi** người dùng, không chỉ nhà phát hành; với người chưa bán gì thì
  luôn bằng 0. Làm vậy để không phải rẽ nhánh theo loại tài khoản ở mọi chỗ đọc số dư.
- Hai ví nằm trên cùng một bản ghi người dùng, không tách sang nơi lưu riêng — để luồng mua hàng
  giữ nguyên số lượng khoá nó đang giữ và không sinh thứ tự khoá mới.
- Thứ tự trừ tiền (ví mua trước, ví bán sau) là cố định, người dùng không chọn được.
- Người mua chấp nhận nhìn thấy hai dòng lịch sử cho một đơn hàng; không gộp lại khi hiển thị.
- Ngưỡng rút tối thiểu, thời gian chờ giữa hai đơn rút, và quy trình duyệt chi giữ nguyên.
- Phần hoa hồng của sàn và tỉ lệ chia giữ nguyên.
- Dữ liệu tiền hiện có gần như toàn bộ là dữ liệu thử: 36.000đ tiền mặt thật đã vào hệ thống,
  15.994.000đ là tiền tự phát hành, và phần tiền bán hàng thật chỉ khoảng 13.400đ của 3 đơn
  ngày 2026-11-27. Quyết định không bảo toàn quyền rút của phần tiền bán hàng cũ (FR-035) đứng
  trên giả định này. **Nếu lượng tiền bán hàng thật tăng đáng kể trước khi deploy thì phải xem
  lại FR-035.**

---

## Out of Scope

- **Hoàn tiền đơn hàng.** Đã chốt bỏ (lần thứ hai). Trạng thái đơn hàng giữ nguyên một giá trị.
- **Giữ tiền bảo hành / tạm giữ tiền của người bán một khoảng thời gian.** Thiết kế cũ còn lưu
  lại nhưng không nằm trong phạm vi này.
- **Chuyển tiền từ ví bán hàng sang ví mua hàng theo yêu cầu người dùng.** Không cần, vì ví bán
  hàng đã tiêu được trực tiếp.
- **Đường bù tiền *rút được* khi sàn có lỗi.** Quản trị viên chỉ cộng được vào ví mua hàng; khi
  gặp ca thật sẽ làm riêng, có kiểm toán.
- **Người dùng thường (không phải nhà phát hành) rút tiền.** Giữ nguyên quyết định cũ.
- **Gộp hai dòng lịch sử của một đơn hàng khi hiển thị.**
- **Bảo toàn quyền rút cho tiền bán hàng kiếm được TRƯỚC khi tách ví.** Khoảng 13.400đ của 3 đơn
  ngày 2026-11-27 sẽ nằm ở ví mua hàng và không rút được. Chấp nhận có chủ ý (phiên 2026-12-09).

---

## Dependencies

- Sổ cái ví (spec 011), chia hoa hồng (spec 010), tạo đơn rút tiền (spec 012) và duyệt đơn rút
  tiền (spec 013) đều đã ở production — spec này sửa trực tiếp lên chúng.
- Cần **xác nhận phiên bản Postgres của cơ sở dữ liệu production** trước khi lên kế hoạch: cách
  giữ ràng buộc chống ghi trùng ở FR-026 phụ thuộc vào phiên bản. Máy local đang dùng Postgres
  17; phiên bản trên Cloud SQL chưa được kiểm.
- Cần phối hợp với phía giao diện trước khi deploy (FR-042).
- Cần cửa sổ deploy không có đơn rút tiền nào đang treo (FR-040, FR-041).
