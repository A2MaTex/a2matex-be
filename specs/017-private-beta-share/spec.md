# Feature Specification: Chia sẻ bản dùng thử riêng tư (private beta)

**Feature Branch**: `feat/private-beta-share` (sẽ tách từ `staging`)

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Publisher bấm Build trong Studio để tạo một bản build PRIVATE (không lên marketplace), sau đó mời người dùng đã đăng ký qua email kèm khoảng thời gian truy cập from–to. Người nhận chấp nhận lời mời và nhận quyền dùng bản beta đó qua Launcher. Nếu build hỏng ở bất kỳ khâu nào, hệ thống gửi email báo cho publisher."

---

## Bối cảnh

Hiện tại một workflow chỉ đến tay người khác bằng đúng một con đường: publisher submit lên
sàn, admin duyệt, hệ thống đóng gói và phát hành, người mua trả tiền rồi tải qua Launcher.
Không có cách nào để publisher đưa bản dựng cho một người cụ thể — đồng nghiệp cùng làm,
người test hộ, hay một người bạn — mà không đẩy sản phẩm ra chợ công khai.

Hệ quả thực tế: muốn ai đó chạy thử workflow của mình, publisher phải viết mô tả sản phẩm,
đặt giá, chờ admin duyệt, rồi nhờ người kia **mua** chính sản phẩm của mình. Đó là ba bước
thừa và một giao dịch giả cho một việc đáng lẽ chỉ là "gửi bản thử cho người này xem".

### Những gì đã có sẵn và sẽ dùng lại

| Thành phần | Trạng thái |
|---|---|
| Quét và biên dịch workflow (`submission.scan.requested`) | Đang chạy, dùng lại nguyên vẹn |
| Đóng gói, mã hoá, tải lên lưu trữ (`product-release.build.requested`) | Đang chạy, dùng lại nguyên vẹn |
| Cấp phép thực thi và phiên chạy (lease) | Đang chạy, cần thêm phân biệt kênh |
| Gửi email giao dịch | Đang chạy, cần thêm 3 mẫu thư |
| Thư viện và tải gói ở Launcher | Đang chạy, cần một đường riêng cho bản beta |

**Tính năng này không dựng dây chuyền dựng bản mới.** Nó thêm một *loại* bản dựng đi qua
đúng dây chuyền đang chạy, khác đúng một điểm: bản riêng tư không qua bước admin duyệt mà
tự được chấp nhận khi quét sạch lỗi.

### Vì sao là lúc này

Dây chuyền dựng bản và cấp phép đã hoàn chỉnh và chạy thật trên production. Thứ duy nhất
còn thiếu là một kênh phân phối không đi qua chợ. Chi phí thêm kênh này thấp vì nó tái sử
dụng gần như toàn bộ đường đã có; phần tốn công nhất không phải tính năng mới mà là **tách
quyền sở hữu theo kênh** để quyền dùng thử không bị nhầm thành quyền đã mua.

---

## Clarifications

### Session 2026-12-15

Toàn bộ 15 quyết định dưới đây đã được chủ repo chốt trực tiếp. Không còn mục nào treo.

- **Q**: Dựng bản riêng tư theo kiến trúc nào — một job điều phối tuần tự riêng, hay tái
  dùng dây chuyền hai chặng đang chạy?
  **A**: **Tái dùng dây chuyền hai chặng.** Khác biệt duy nhất: bản riêng tư quét sạch lỗi
  thì tự được chấp nhận, bỏ hẳn bước admin duyệt. Không thêm bảng theo dõi công việc, không
  thêm cơ chế giành quyền xử lý, không thêm bộ khôi phục định kỳ, không thêm kênh truyền tin
  mới. *(Đảo ngược đề xuất trong `docs/a2matex-private-beta-implementation.md`.)*

- **Q**: Một người vừa **mua** sản phẩm vừa được **mời dùng thử** sản phẩm đó thì lưu quyền
  thế nào, khi ràng buộc hiện tại chỉ cho phép một bản ghi quyền trên mỗi cặp (người dùng,
  sản phẩm)?
  **A**: **Tách quyền theo kênh.** Khoá duy nhất đổi thành (người dùng, sản phẩm, kênh);
  một người giữ song song được quyền ở kênh công khai và kênh riêng tư. Lý do chủ repo đưa
  ra: bản chia sẻ và bản trên chợ là **hai bản dựng khác nhau**, nên phải là hai quyền khác
  nhau. *(Đảo ngược đề xuất trong tài liệu nguồn.)*

- **Q**: Quyền ở kênh riêng tư mở khoá được những bản nào?
  **A**: **Đúng một bản** — bản dùng thử hiện hành của sản phẩm. Bản dùng thử cũ ngừng chạy
  được ngay khi có bản mới. Quyền riêng tư không chạm được bản công khai và ngược lại.

- **Q**: Bản riêng tư có phải điền đủ thông tin sản phẩm như khi lên chợ không?
  **A**: **Không.** Chỉ cần tên (trống thì lấy tên dự án). Đường dẫn thân thiện, mô tả ngắn,
  mô tả dài, ảnh đại diện đều không bắt buộc. Nhánh công khai giữ nguyên mọi ràng buộc.

- **Q**: Nút Build ở Studio thu thập những gì?
  **A**: **Chỉ ghi chú thay đổi**, không bắt buộc, mặc định "Beta build". Số hiệu phiên bản
  tự sinh; phiên bản tối thiểu của Launcher và Runtime lấy từ cấu hình hệ thống; phần thông
  tin dành cho admin duyệt bỏ trống vì không có bước duyệt.

- **Q**: Đánh số phiên bản bản dùng thử thế nào khi phiên bản công khai và riêng tư dùng
  chung không gian tên?
  **A**: **Tự sinh hậu tố** dạng `0.0.1-beta.N` tăng dần. Giữ nguyên ràng buộc duy nhất hiện
  có, không đụng vào constraint đang chạy.

- **Q**: Sản phẩm đang có bản dùng thử dựng dở thì còn submit lên chợ được không?
  **A**: **Được.** Tách ô chờ theo loại: mỗi loại một ô độc lập, mỗi loại vẫn chỉ được một
  lượt đang mở.
  > **Bổ sung ở vòng 4 và 5**: tách theo loại thôi là chưa đủ. Vòng 4 thêm phân loại kênh cho
  > bản đông cứng workflow (nếu không, cùng một phiên bản nháp không dùng được cho hai kênh).
  > Vòng 5 thêm điều kiện lượt quét phải **còn sống** mới tính là chiếm ô chờ.

- **Q**: Bản dùng thử cũ xử lý ra sao khi có bản mới?
  **A**: **Xoá tệp gói và bản ghi tệp** để thu hồi dung lượng, nhưng **giữ bản ghi phát
  hành** (đánh dấu vô hiệu, bỏ tham chiếu tệp). Lý do kỹ thuật: phiên chạy đã cấp tham chiếu
  tới bản phát hành bằng khoá ngoại không cho xoá, nên xoá bản ghi sẽ hỏng ngay khi đã từng
  có người chạy.

- **Q**: Mời một địa chỉ thư chưa có tài khoản thì sao?
  **A**: **Từ chối**, không gửi thư, không tạo bản ghi lời mời.

- **Q**: Thời hạn truy cập tính từ lúc nào?
  **A**: Publisher nhập mốc bắt đầu và mốc kết thúc **tuyệt đối** lúc gửi lời mời. Người
  nhận chấp nhận muộn thì mất phần thời gian đã trôi qua.

- **Q**: Người được mời có cần tư cách khách hàng đang hoạt động không?
  **A**: **Có**, và chặn ngay từ lúc mời chứ không để đến lúc chấp nhận mới báo.

- **Q**: Publisher dựng bản dùng thử mới thì người đã chấp nhận có phải mời lại không?
  **A**: **Không.** Quyền bám sản phẩm và con trỏ bản dùng thử hiện hành, nên tự theo bản mới.

- **Q**: Publisher can thiệp được tới đâu sau khi đã gửi lời mời?
  **A**: **Huỷ được lời mời đang chờ, và thu hồi được quyền đã cấp.** Phiên đang chạy để hết
  hạn tự nhiên — thu hồi chỉ chặn cấp phiên mới và chặn gia hạn, không ngắt giữa chừng.

- **Q**: Lời mời đang chờ sống bao lâu, và mời trùng thì sao?
  **A**: **Không có hạn riêng**, không cần tác vụ quét định kỳ. Mời trùng cùng người cùng sản
  phẩm thì trả lại lời mời đang treo và gửi lại thư, không tạo bản ghi thứ hai.

- **Q**: Gửi thư báo kết quả dựng bản trong những trường hợp nào?
  **A**: **Cả bốn** — workflow sai (gửi ngay kèm danh sách lỗi), lỗi hạ tầng khi quét (chỉ
  gửi sau khi hết lượt thử lại), hỏng lúc đóng gói, và **dựng thành công** (báo bản dùng thử
  đã sẵn sàng kèm số hiệu phiên bản).
  > **Sửa ở vòng 5**: loại "lỗi hạ tầng khi quét" đã bị bỏ — không cài được. Còn **ba** loại.

### Session 2026-12-15 (vòng 2)

Hai mục dưới đây là "mặc định đề xuất" trong tài liệu nguồn mà bản nháp đầu của spec này đã
nâng thẳng lên thành yêu cầu bắt buộc khi chưa hỏi. Đã đưa lại cho chủ repo quyết định.

- **Q**: Publisher có gửi lời mời được **trước** khi sản phẩm có bản dùng thử đầu tiên không?
  **A**: **Không.** Phải có bản dùng thử rồi mới mời được. Đổi lấy việc người nhận bấm chấp
  nhận là tải được ngay, không gặp thư viện rỗng; chấp nhận bất tiện là publisher phải quay
  lại màn hình đó sau khi dựng xong.

- **Q**: Bản thân publisher chạy thử bản dùng thử của chính mình bằng đường nào?
  **A**: **Quyền chủ sở hữu, tự động.** Publisher luôn thấy, tải và chạy được bản dùng thử của
  sản phẩm mình mà không cần bản ghi quyền nào. Vì vậy tự mời chính mình là thao tác thừa và
  bị từ chối.

### Session 2026-12-16 (vòng 4)

Phát sinh sau khi đối chiếu với `docs/a2matex-share-project-implementation-v3.md`. Tài liệu đó
bắt được **một lỗ hổng thật** trong bản spec này.

- **Q**: Build bản dùng thử từ một phiên bản nháp, rồi submit chính phiên bản nháp đó lên chợ
  sẽ bị chặn vì ràng buộc duy nhất `(dự án, phiên bản nháp)` trên bản đông cứng workflow. Xử lí
  sao?
  **A**: **Thêm phân loại kênh vào bản đông cứng workflow**, đổi ràng buộc duy nhất thành ràng
  buộc chỉ áp cho kênh công khai. Hai kênh độc lập thật sự, và FR-008 trở thành đúng.
  Đo được: trong toàn bộ mã nguồn **không có truy vấn nào dùng khoá cũ làm bộ chọn tra cứu**,
  nên đổi nó không làm gãy đường đọc nào ([R14](./research.md)).

- **Q**: Tệp gói của bản dùng thử cũ xoá ngay hay chờ hết hạn liên kết tải?
  **A**: **Xoá ngay, giữ nguyên quyết định #8.** Quyết định #3 đã khiến bản cũ không chạy được
  nữa nên giữ tệp lại không để làm gì. Thiệt hại duy nhất là người đang tải dở bị đứt; bấm lại
  thì nhận bản mới.

### Session 2026-12-16 (vòng 5)

Phát sinh khi soi "build hỏng thì chuyện gì xảy ra". Hai mục dưới đây là **lỗ hổng trong bản
spec trước**, không phải yêu cầu mới.

- **Q**: Quét gặp lỗi hạ tầng và hết lượt thử lại thì lượt dựng nằm lại ở trạng thái chờ quét,
  mà trạng thái đó bị tính là "đang mở" nên chặn mọi lượt dựng riêng tư tiếp theo. Publisher
  tự thoát được không?
  **A**: **Lượt quét đã chết không tính là đang mở.** Với kênh riêng tư, ô chờ chỉ tính khi
  trạng thái quét là đang xếp hàng hoặc đang chạy. Quét lỗi hạ tầng coi như đã chết, publisher
  bấm Build lại là chạy. Kênh công khai giữ nguyên luật cũ. Tài liệu v3 gặp đúng vấn đề này và
  chọn sống chung (KL-02); ở đây không chấp nhận, vì một sự cố mạng thoáng qua không nên làm
  publisher mất quyền dựng bản cho tới khi có người trực.

- **Q**: Thư báo lỗi hạ tầng "chỉ gửi sau khi hết lượt thử lại" không cài được, vì handler
  không có cách nào biết nó đang ở lượt thử thứ mấy. Xử lí sao?
  **A**: **Bỏ loại thư đó.** Giữ ba loại còn lại: workflow sai, đóng gói hỏng, và thành công.
  Lỗi hạ tầng thì Studio đang theo dõi trạng thái sẽ thấy. Không sửa hạ tầng hàng đợi.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Publisher dựng được bản dùng thử riêng tư (Priority: P1)

Publisher mở dự án của mình trong Studio, bấm Build, tuỳ ý ghi một dòng mô tả thay đổi. Hệ
thống nhận yêu cầu ngay, quét và biên dịch workflow, rồi đóng gói thành bản dùng thử. Khi
xong, publisher thấy bản dùng thử hiện hành của dự án cùng số hiệu phiên bản. Bản này không
xuất hiện ở bất kỳ chỗ nào trên chợ.

**Why this priority**: Không có bản dựng thì không có gì để chia sẻ. Đây là nền của mọi câu
chuyện còn lại, và tự nó đã có giá trị — publisher có một bản đóng gói để kiểm tra workflow
của mình đi hết dây chuyền mà không phải lên chợ.

**Independent Test**: Dựng bản dùng thử cho một dự án chưa từng có sản phẩm, kiểm tra sản
phẩm được tạo ở trạng thái nháp, bản phát hành riêng tư được đóng gói và con trỏ bản dùng
thử trỏ đúng vào nó; đồng thời kiểm tra chợ công khai không thấy sản phẩm đó.

**Acceptance Scenarios**:

1. **Given** một dự án chưa có sản phẩm nào và chủ dự án là publisher đang hoạt động,
   **When** publisher yêu cầu dựng bản dùng thử, **Then** hệ thống tạo sản phẩm ở trạng thái
   nháp, tạo lượt dựng loại riêng tư, và trả về định danh để theo dõi tiến độ.
2. **Given** sản phẩm chưa điền mô tả ngắn, mô tả dài và chưa có ảnh đại diện, **When**
   publisher yêu cầu dựng bản dùng thử, **Then** yêu cầu vẫn được chấp nhận và dùng tên dự án
   làm tên sản phẩm.
3. **Given** một lượt dựng riêng tư quét sạch lỗi, **When** quá trình quét kết thúc, **Then**
   lượt dựng tự được chấp nhận mà không cần admin thao tác, và chuyển sang khâu đóng gói.
4. **Given** đóng gói xong và phát hành thành công, **When** giao dịch phát hành kết thúc,
   **Then** con trỏ bản dùng thử của sản phẩm trỏ vào bản phát hành mới và số hiệu phiên bản
   mang hậu tố dùng thử.
5. **Given** sản phẩm đã có bản dùng thử, **When** publisher dựng bản kế tiếp, **Then** số
   hiệu phiên bản tăng lên một bậc và không đụng số hiệu nào đang có của sản phẩm.
6. **Given** đã có một lượt dựng riêng tư đang mở, **When** publisher yêu cầu dựng tiếp,
   **Then** hệ thống từ chối và chỉ ra lượt đang chạy.
7. **Given** đã có một lượt dựng riêng tư đang mở, **When** publisher submit sản phẩm lên chợ,
   **Then** yêu cầu lên chợ **vẫn được chấp nhận** vì hai loại dùng ô chờ riêng.
8. **Given** một lượt dựng riêng tư đã dùng phiên bản nháp 12, **When** publisher submit chính
   phiên bản nháp 12 đó lên chợ mà không sửa gì thêm, **Then** yêu cầu được chấp nhận và tạo ra
   một bản đông cứng workflow riêng cho kênh công khai.
9. **Given** đã submit phiên bản nháp 12 lên chợ, **When** publisher submit lại chính phiên bản
   đó lên chợ lần nữa, **Then** hệ thống từ chối — luật cũ của kênh công khai giữ nguyên.
10. **Given** một lượt dựng riêng tư có bước quét kết thúc bằng lỗi hạ tầng sau khi hết lượt
    thử, **When** publisher yêu cầu dựng tiếp, **Then** yêu cầu **được chấp nhận** — lượt đã
    chết không chiếm ô chờ.
11. **Given** hai lượt dựng riêng tư cùng sống và lượt **cũ hơn** phát hành muộn hơn, **When**
    lượt cũ hoàn tất, **Then** bản phát hành của nó được đánh dấu đã phát hành nhưng con trỏ
    bản dùng thử **vẫn trỏ vào lượt mới hơn**.

---

### User Story 2 - Publisher mời người khác và người đó nhận được quyền (Priority: P1)

Publisher mở bản dùng thử của mình, nhập địa chỉ thư của người muốn chia sẻ, chọn khoảng
thời gian truy cập từ ngày nào đến ngày nào, rồi gửi. Người nhận nhận được thư, mở danh sách
lời mời trong ứng dụng, bấm chấp nhận, và từ đó có quyền dùng bản dùng thử trong đúng khoảng
thời gian publisher đã đặt.

**Why this priority**: Đây chính là mục đích của tính năng. Dựng bản xong mà không chia sẻ
được thì chưa giải quyết vấn đề nào.

**Independent Test**: Với một bản dùng thử có sẵn, gửi lời mời tới một tài khoản khác, chấp
nhận bằng tài khoản đó, rồi kiểm tra quyền kênh riêng tư được tạo đúng mốc thời gian và quyền
ở kênh công khai của người đó (nếu có) không bị động vào.

**Acceptance Scenarios**:

1. **Given** sản phẩm đã có bản dùng thử và người nhận là tài khoản khách hàng đang hoạt động,
   **When** publisher gửi lời mời kèm mốc bắt đầu và kết thúc, **Then** hệ thống tạo lời mời
   ở trạng thái chờ và gửi thư tới người nhận.
2. **Given** địa chỉ thư chưa có tài khoản, **When** publisher gửi lời mời, **Then** hệ thống
   từ chối, không gửi thư và không tạo bản ghi nào.
3. **Given** người nhận không có tư cách khách hàng đang hoạt động, **When** publisher gửi lời
   mời, **Then** hệ thống từ chối ngay tại bước mời.
4. **Given** publisher tự nhập địa chỉ thư của chính mình, **When** gửi lời mời, **Then** hệ
   thống từ chối.
5. **Given** đã có một lời mời đang chờ cho cùng người và cùng sản phẩm, **When** publisher gửi
   lại, **Then** hệ thống trả về đúng lời mời đang treo, gửi lại thư, và không tạo bản ghi thứ hai.
6. **Given** một lời mời đang chờ, **When** người nhận chấp nhận, **Then** hệ thống tạo quyền
   ở kênh riêng tư với đúng mốc bắt đầu và kết thúc publisher đã đặt, và chuyển lời mời sang
   trạng thái đã chấp nhận trong cùng một giao dịch.
7. **Given** người nhận **đã mua** sản phẩm đó trước đó, **When** họ chấp nhận lời mời dùng
   thử, **Then** quyền đã mua giữ nguyên không bị ghi đè, và quyền dùng thử nằm ở một bản ghi
   riêng.
8. **Given** hai yêu cầu chấp nhận cùng lúc cho một lời mời, **When** cả hai cùng xử lý,
   **Then** chỉ đúng một quyền được tạo.
9. **Given** một người không phải người nhận, **When** họ gọi chấp nhận lời mời đó, **Then**
   hệ thống từ chối và không tiết lộ lời mời tồn tại hay không.

---

### User Story 3 - Người được mời tải và chạy bản dùng thử (Priority: P2)

Người đã chấp nhận lời mời mở Launcher, thấy một mục riêng dành cho bản dùng thử, tải gói về
và chạy. Khi publisher dựng bản mới, họ thấy có bản cập nhật và tải bản mới.

**Why this priority**: Không có bước này thì quyền được cấp không dùng được vào việc gì. Nhưng
nó đứng sau US2 vì có thể kiểm chứng quyền đã cấp đúng trước khi làm phần thư viện.

**Independent Test**: Với một tài khoản đang giữ quyền kênh riêng tư, gọi thư viện bản dùng
thử và kiểm tra chỉ thấy đúng sản phẩm được mời; tải gói và xin phiên chạy thành công; sau đó
kiểm tra cùng tài khoản đó không tải được gói của bản công khai cùng sản phẩm.

**Acceptance Scenarios**:

1. **Given** một tài khoản giữ quyền kênh riêng tư còn hiệu lực, **When** họ mở thư viện bản
   dùng thử, **Then** danh sách chứa sản phẩm đó kèm số hiệu phiên bản, dấu vân tay gói và
   phiên bản Launcher/Runtime tối thiểu.
2. **Given** một tài khoản không giữ quyền riêng tư nào, **When** họ mở thư viện bản dùng thử,
   **Then** danh sách rỗng.
3. **Given** một tài khoản chỉ giữ quyền kênh riêng tư, **When** họ mở thư viện công khai,
   **Then** sản phẩm dùng thử **không** xuất hiện ở đó.
4. **Given** một tài khoản giữ quyền kênh riêng tư, **When** họ xin tải gói của **bản công
   khai** cùng sản phẩm, **Then** hệ thống từ chối.
5. **Given** một tài khoản chỉ giữ quyền đã mua ở kênh công khai, **When** họ xin tải gói của
   bản dùng thử, **Then** hệ thống từ chối.
6. **Given** quyền riêng tư còn hiệu lực, **When** người dùng xin phiên chạy cho bản dùng thử
   hiện hành, **Then** phiên được cấp.
7. **Given** publisher đã dựng bản dùng thử mới, **When** người dùng xin phiên chạy cho bản
   dùng thử **cũ**, **Then** hệ thống từ chối vì chỉ bản hiện hành mới mở khoá được.
8. **Given** publisher dựng bản dùng thử mới, **When** người đã chấp nhận mở thư viện,
   **Then** họ thấy bản mới mà không cần được mời lại.
9. **Given** thời hạn truy cập đã qua, **When** người dùng xin tải gói hoặc xin phiên chạy,
   **Then** hệ thống từ chối.
10. **Given** một publisher chưa mời ai và chưa tự cấp quyền cho mình, **When** họ mở thư viện
    bản dùng thử, **Then** họ thấy bản dùng thử của chính sản phẩm mình và tải, chạy được.
11. **Given** một publisher khác, **When** họ mở thư viện bản dùng thử, **Then** bản dùng thử
    không thuộc sản phẩm của họ **không** xuất hiện, và xin tải gói của bản đó bị từ chối.

---

### User Story 4 - Publisher biết bản dựng của mình ra sao (Priority: P2)

Publisher bấm Build rồi chuyển sang việc khác. Khi dây chuyền cho ra một **kết quả nghiệp vụ**
— workflow sai, đóng gói hỏng, hoặc thành công — họ nhận được một thư báo. Thư báo hỏng nói rõ
workflow sai ở đâu để sửa; thư báo thành công cho biết bản dùng thử nào đã sẵn sàng.

Lỗi hạ tầng thoáng qua **không** sinh thư: hệ thống không có cách nào biết lúc nào là lần thử
cuối, nên gửi thư sẽ hoặc báo động giả hoặc không bao giờ gửi. Trạng thái đó đọc qua màn hình
theo dõi tiến độ trong Studio.

**Why this priority**: Dựng bản chạy bất đồng bộ và có thể mất vài phút. Không có thư báo thì
publisher phải tự ngồi canh, và một bản hỏng âm thầm sẽ nằm im không ai biết.

**Independent Test**: Cho một workflow cố ý sai đi qua dây chuyền, kiểm tra thư báo lỗi được
gửi đúng một lần kèm danh sách lỗi; cho cùng thông điệp được giao lại lần nữa và kiểm tra
không có thư thứ hai.

**Acceptance Scenarios**:

1. **Given** một lượt dựng riêng tư có workflow sai cấu trúc hoặc không biên dịch được,
   **When** bước quét kết thúc, **Then** publisher nhận thư báo ngay kèm danh sách lỗi, và
   lượt dựng dừng lại không thử lại.
2. **Given** bước quét gặp lỗi hạ tầng, **When** thử lại hết lượt rồi vào hàng đợi lỗi,
   **Then** **không thư nào** được gửi, và trạng thái lỗi vẫn đọc được qua màn hình theo dõi
   tiến độ.
3. **Given** bước quét gặp lỗi hạ tầng rồi hết lượt thử, **When** publisher bấm Build lại,
   **Then** lượt dựng mới được chấp nhận — lượt chết không khoá chức năng dựng bản.
4. **Given** khâu đóng gói hoặc tải lên hỏng không cứu được, **When** lượt dựng kết thúc thất
   bại, **Then** publisher nhận thư báo hỏng, không lộ chi tiết kỹ thuật nội bộ.
5. **Given** dựng bản thành công, **When** bản dùng thử được phát hành, **Then** publisher nhận
   thư báo sẵn sàng kèm số hiệu phiên bản.
6. **Given** một thông điệp đã làm phát sinh thư báo, **When** thông điệp đó được giao lại,
   **Then** không có thư thứ hai được gửi.
7. **Given** một lượt dựng **công khai** hỏng, **When** quá trình kết thúc, **Then** hành vi
   giữ nguyên như hiện nay, không phát sinh thư mới.

---

### User Story 5 - Publisher rút lại quyền đã chia sẻ (Priority: P3)

Publisher gửi nhầm lời mời, hoặc đợt dùng thử kết thúc sớm. Họ huỷ lời mời chưa ai bấm, hoặc
thu hồi quyền của người đã nhận. Người bị thu hồi không mở được bản dùng thử nữa; phiên đang
chạy dở để chạy nốt tới khi hết hạn.

**Why this priority**: Là lưới an toàn, không phải đường đi chính. Thiếu nó tính năng vẫn dùng
được, nhưng gửi nhầm thì không sửa được.

**Independent Test**: Gửi lời mời rồi huỷ, kiểm tra người nhận không chấp nhận được nữa; chấp
nhận một lời mời khác rồi thu hồi, kiểm tra không xin được phiên chạy mới.

**Acceptance Scenarios**:

1. **Given** một lời mời đang chờ, **When** publisher huỷ, **Then** lời mời chuyển sang trạng
   thái đã huỷ và người nhận không chấp nhận được nữa.
2. **Given** một lời mời đã chấp nhận, **When** publisher thu hồi quyền, **Then** quyền kênh
   riêng tư chuyển sang trạng thái thu hồi và có ghi vết kiểm toán.
3. **Given** quyền vừa bị thu hồi và người dùng đang có phiên chạy còn hạn, **When** phiên đó
   còn hiệu lực, **Then** phiên chạy nốt tới khi hết hạn.
4. **Given** quyền đã bị thu hồi, **When** người dùng xin phiên mới hoặc xin gia hạn phiên,
   **Then** hệ thống từ chối.
5. **Given** quyền đã bị thu hồi, **When** publisher mời lại chính người đó, **Then** lời mời
   mới được tạo bình thường.
6. **Given** một publisher khác, **When** họ huỷ hoặc thu hồi lời mời không thuộc sản phẩm của
   mình, **Then** hệ thống từ chối.

---

### Edge Cases

- **Dự án chưa từng có sản phẩm**: lượt dựng đầu tiên tự tạo sản phẩm ở trạng thái nháp. Hai
  yêu cầu dựng cùng lúc phải chỉ tạo ra một sản phẩm.
- **Sản phẩm đã bị đình chỉ hoặc lưu trữ**: không cho dựng bản dùng thử mới; quyền đang có xử
  lý theo đúng chính sách hiện hành của từng trạng thái.
- **Publisher bị khoá tài khoản sau khi đã chia sẻ**: người đã nhận quyền có còn chạy được
  không — xử lý theo đúng chính sách đang áp dụng cho sản phẩm công khai, không đặt luật riêng.
- **Thông điệp quét bị giao lại sau khi lượt dựng đã được chấp nhận**: không được chấp nhận
  lần hai, không được phát sinh lượt đóng gói thứ hai.
- **Dựng bản mới hỏng giữa chừng**: bản dùng thử đang có phải còn nguyên và còn chạy được;
  con trỏ bản dùng thử không được đổi khi chưa phát hành xong.
- **Hai yêu cầu dựng cùng lúc cho một dự án**: chỉ một lượt được mở **khi lượt trước còn đang
  quét**. Một khi lượt trước đã được chấp nhận và chuyển sang khâu đóng gói, nó không còn chiếm
  ô chờ, nên hai lượt có thể cùng sống — xem mục con trỏ dưới đây.
- **Hai lượt dựng cùng sống, lượt cũ về đích muộn hơn**: con trỏ bản dùng thử **không được lùi**
  về lượt cũ. Bản phát hành của lượt cũ vẫn hợp lệ và vẫn được đánh dấu đã phát hành, chỉ không
  còn là bản hiện hành.
- **Quét kết thúc bằng lỗi hạ tầng sau khi hết lượt thử**: lượt dựng đó nằm lại như một bản ghi
  chết và **không được khoá** chức năng dựng bản của publisher. Không có admin nào theo dõi kênh
  riêng tư để gỡ kẹt giúp.
- **Thu dọn bản dùng thử cũ hỏng** (xoá tệp không thành công): bản dùng thử mới vẫn phải dùng
  được; việc thu dọn hỏng không được làm lượt dựng thất bại.
- **Mốc kết thúc nằm trong quá khứ hoặc trước mốc bắt đầu**: từ chối ngay lúc gửi lời mời.
- **Chấp nhận lời mời sau khi mốc kết thúc đã trôi qua**: quyền được tạo nhưng hết hạn ngay —
  đây là hệ quả đã biết và chấp nhận của việc dùng mốc thời gian tuyệt đối.
- **Người nhận bị khoá tài khoản giữa lúc lời mời đang chờ**: kiểm tra lại tư cách tại bước
  chấp nhận, không chỉ tại bước mời.
- **Sản phẩm vừa có bản công khai vừa có bản dùng thử**: hai con trỏ độc lập; dựng bản dùng
  thử không được chạm vào con trỏ bản công khai và ngược lại.

---

## Requirements *(mandatory)*

### Functional Requirements

#### Dựng bản dùng thử

- **FR-001**: Hệ thống MUST cho phép publisher đang hoạt động yêu cầu dựng một bản dùng thử
  riêng tư cho dự án của chính mình.
- **FR-002**: Hệ thống MUST tự tạo sản phẩm tương ứng với dự án ở lần dựng đầu tiên nếu chưa
  có, và đặt sản phẩm đó ở trạng thái nháp để nó không xuất hiện trên chợ.
- **FR-003**: Hệ thống MUST phân biệt lượt dựng riêng tư với lượt dựng công khai bằng một
  thuộc tính loại, mặc định là công khai cho mọi dữ liệu đang có.
- **FR-004**: Hệ thống MUST chỉ bắt buộc tên sản phẩm cho lượt dựng riêng tư; khi tên trống
  thì dùng tên dự án. Đường dẫn thân thiện, mô tả ngắn, mô tả dài và ảnh đại diện MUST NOT
  là điều kiện bắt buộc.
- **FR-005**: Hệ thống MUST giữ nguyên toàn bộ điều kiện bắt buộc hiện có cho lượt dựng công
  khai.
- **FR-006**: Hệ thống MUST chỉ nhận ghi chú thay đổi từ người dùng cho lượt dựng riêng tư, và
  tự điền số hiệu phiên bản cùng phiên bản Launcher/Runtime tối thiểu từ cấu hình hệ thống.
- **FR-007**: Hệ thống MUST tự sinh số hiệu phiên bản cho bản dùng thử theo dạng có hậu tố
  đánh dấu bản thử, tăng dần, và không được trùng với bất kỳ số hiệu nào đang có của sản phẩm.
- **FR-007a**: Hậu tố MUST lấy từ **số thứ tự lượt dựng** của sản phẩm — đại lượng được cấp
  trong cùng giao dịch tạo lượt dựng, dưới khoá sản phẩm. MUST NOT lấy từ số lượng bản phát
  hành: bản phát hành được tạo ở tiến trình xử lý nền ngoài mọi khoá, nên hai lượt dựng cùng
  sống sẽ tính ra cùng một số hiệu và lượt về sau hỏng **sau khi đã quét và đóng gói xong**.
- **FR-007b**: Số hiệu bản dùng thử được phép có **khoảng trống** khi xen giữa là lượt dựng
  công khai hoặc lượt dựng đã chết. FR-007 đòi tăng dần và không trùng, không đòi liên tục.
- **FR-008**: Hệ thống MUST cho phép một lượt dựng riêng tư và một lượt dựng công khai cùng mở
  trên một sản phẩm, nhưng MUST NOT cho phép hai lượt cùng loại cùng mở.
- **FR-008a**: Một phiên bản nháp đã dùng cho lượt dựng riêng tư MUST vẫn dùng được cho lượt
  dựng công khai, và ngược lại. Bản đông cứng workflow MUST mang phân loại kênh, và ràng buộc
  "một phiên bản nháp một bản đông cứng" MUST chỉ áp cho kênh công khai.
- **FR-008c**: Với kênh riêng tư, một lượt dựng MUST chỉ bị tính là "đang mở" khi trạng thái
  quét của nó là đang xếp hàng hoặc đang chạy. Lượt dựng có quét kết thúc bằng lỗi hạ tầng
  MUST NOT chặn lượt dựng riêng tư tiếp theo — nếu không, một sự cố mạng thoáng qua sẽ khoá
  publisher khỏi chức năng dựng bản cho tới khi có người can thiệp.
- **FR-008d**: Quy tắc "đang mở" của kênh công khai MUST giữ nguyên không đổi.
- **FR-008b**: Ràng buộc hiện có của kênh công khai MUST giữ nguyên hiệu lực: submit cùng một
  phiên bản nháp lên chợ lần thứ hai vẫn bị chặn.
- **FR-009**: Hệ thống MUST chạy đúng bước quét và biên dịch hiện có cho lượt dựng riêng tư,
  không được bỏ qua bất kỳ kiểm tra nào về workflow, biên dịch hay tương thích Runtime.
- **FR-010**: Hệ thống MUST tự chấp nhận lượt dựng riêng tư khi bước quét sạch lỗi, không cần
  admin thao tác, và MUST từ chối lượt dựng riêng tư có workflow sai mà không thử lại.
- **FR-011**: Hệ thống MUST chỉ bỏ qua các yêu cầu riêng của chợ (thông tin cho admin duyệt,
  bước duyệt) cho lượt dựng riêng tư, và MUST NOT bỏ qua kiểm tra kỹ thuật nào.
- **FR-012**: Hệ thống MUST dùng đúng cơ chế đóng gói, mã hoá và tải lên hiện có cho bản dùng
  thử, không tạo định dạng gói thứ hai.
- **FR-013**: Hệ thống MUST ghi nhận bản dùng thử hiện hành của sản phẩm bằng một con trỏ
  riêng, độc lập hoàn toàn với con trỏ bản công khai.
- **FR-014**: Hệ thống MUST chỉ đổi con trỏ bản dùng thử sau khi bản mới đã phát hành thành
  công; lượt dựng hỏng MUST NOT làm mất bản dùng thử đang có.
- **FR-015**: Khi bản dùng thử mới thay bản cũ, hệ thống MUST thu hồi tệp gói và bản ghi tệp
  của bản cũ, nhưng MUST giữ lại bản ghi phát hành cũ ở trạng thái vô hiệu để không phá vỡ
  tham chiếu từ các phiên chạy đã cấp.
- **FR-016**: Thu hồi tệp bản cũ thất bại MUST NOT làm lượt dựng thất bại.
- **FR-017**: Hệ thống MUST cho publisher xem được trạng thái lượt dựng riêng tư của dự án
  mình, gồm giai đoạn hiện tại, lỗi workflow nếu có, và bản dùng thử hiện hành.
- **FR-018**: Hệ thống MUST xử lý an toàn khi thông điệp dựng bản được giao lại: không tạo
  trùng sản phẩm, lượt dựng hay bản phát hành, và không đưa con trỏ lùi về bản cũ hơn.
- **FR-018a**: Khi hai lượt dựng riêng tư cùng sống, lượt về đích muộn hơn nhưng **cũ hơn**
  MUST NOT đẩy con trỏ bản dùng thử lùi lại. Bản phát hành của nó vẫn MUST được đánh dấu đã
  phát hành — nó là bản dựng hợp lệ, chỉ không còn mới nhất — nhưng con trỏ giữ nguyên.
- **FR-018b**: So sánh "mới hơn" MUST dựa trên số thứ tự lượt dựng của sản phẩm, đọc dưới khoá
  sản phẩm trong cùng giao dịch phát hành.

#### Quyền truy cập theo kênh

- **FR-019**: Hệ thống MUST phân biệt quyền theo kênh công khai và kênh riêng tư, và MUST cho
  phép một người giữ song song hai quyền trên cùng một sản phẩm.
- **FR-020**: Cấp quyền ở một kênh MUST NOT sửa hay ghi đè quyền của người đó ở kênh còn lại.
- **FR-021**: Mọi dữ liệu quyền đang có MUST được quy về kênh công khai khi chuyển đổi, và
  hành vi mua hàng, thư viện, cấp phiên chạy, đối soát doanh thu, báo cáo MUST giữ nguyên kết
  quả như trước đối với dữ liệu đó.
- **FR-021a**: Kênh MUST luôn có giá trị trên mọi bản ghi quyền, không bao giờ để trống. Một
  giá trị trống trong khoá duy nhất sẽ vô hiệu hoá chính ràng buộc mà FR-019 và FR-020 dựa
  vào, khiến hai quyền trùng cùng tồn tại mà không có lỗi nào được báo.
- **FR-022**: Quyền kênh riêng tư MUST chỉ mở khoá đúng bản dùng thử hiện hành của sản phẩm.
- **FR-023**: Quyền kênh riêng tư MUST NOT mở khoá bất kỳ bản phát hành công khai nào, và
  quyền kênh công khai MUST NOT mở khoá bản dùng thử.
- **FR-024**: Quyền kênh riêng tư MUST NOT được tính là một lượt mua trong bất kỳ báo cáo,
  thống kê hay đối soát doanh thu nào.
- **FR-025**: Hệ thống MUST kiểm tra kênh ở cả bước cho tải gói và bước cấp phiên chạy, không
  chỉ dựa vào định danh bản phát hành do phía gọi gửi lên.

#### Lời mời

- **FR-026**: Hệ thống MUST cho phép publisher gửi lời mời dùng thử bằng địa chỉ thư, kèm mốc
  bắt đầu và mốc kết thúc truy cập.
- **FR-027**: Hệ thống MUST từ chối lời mời khi địa chỉ thư chưa có tài khoản, không gửi thư
  và không tạo bản ghi.
- **FR-028**: Hệ thống MUST từ chối lời mời khi người nhận không có tư cách khách hàng đang
  hoạt động, ngay tại bước gửi lời mời.
- **FR-029**: Hệ thống MUST từ chối publisher tự mời chính mình, vì chủ sở hữu đã có đường
  truy cập riêng theo FR-049b.
- **FR-030**: Hệ thống MUST từ chối lời mời khi sản phẩm chưa có bản dùng thử nào.
- **FR-031**: Hệ thống MUST từ chối mốc kết thúc nằm trước mốc bắt đầu hoặc nằm trong quá khứ.
- **FR-032**: Hệ thống MUST đảm bảo mỗi cặp (người nhận, sản phẩm) chỉ có tối đa một lời mời
  đang chờ, bằng ràng buộc ở tầng dữ liệu chứ không chỉ kiểm tra ở tầng ứng dụng.
- **FR-033**: Gửi lại lời mời cho cùng người và cùng sản phẩm MUST trả về lời mời đang treo và
  gửi lại thư, MUST NOT tạo bản ghi thứ hai.
- **FR-034**: Hệ thống MUST gửi thư thông báo tới người nhận khi lời mời được tạo.
- **FR-035**: Người nhận MUST xem được danh sách lời mời đang chờ của mình, có phân trang, kèm
  tên người gửi, tên sản phẩm và khoảng thời gian truy cập.
- **FR-036**: Chấp nhận lời mời MUST tạo quyền kênh riêng tư với đúng mốc bắt đầu và kết thúc
  đã ghi trong lời mời, và chuyển lời mời sang trạng thái đã chấp nhận trong cùng một giao dịch.
- **FR-036a**: Quyền tạo từ lời mời MUST để trống trường "người cấp" và lưu danh tính người gửi
  cùng định danh lời mời trong ảnh chụp nguồn cấp. Ràng buộc kiểm tra sẵn có buộc trường "người
  cấp" chỉ có giá trị khi nguồn cấp là admin; vi phạm sẽ làm lệnh ghi hỏng lúc chạy.
- **FR-037**: Chấp nhận đồng thời nhiều lần MUST chỉ tạo ra đúng một quyền.
- **FR-038**: Chấp nhận lại một lời mời đã chấp nhận MUST trả về đúng kết quả cũ và chỉ cho
  người nhận hợp lệ.
- **FR-039**: Hệ thống MUST kiểm tra lại tư cách người nhận tại bước chấp nhận, không chỉ tại
  bước gửi lời mời.
- **FR-040**: Chấp nhận lời mời MUST NOT tạo đơn hàng, bút toán ví hay bất kỳ bản ghi thương
  mại nào.
- **FR-041**: Hệ thống MUST cho publisher huỷ lời mời đang chờ của sản phẩm mình.
- **FR-042**: Hệ thống MUST cho publisher thu hồi quyền kênh riêng tư đã cấp trên sản phẩm
  mình, có ghi vết kiểm toán.
- **FR-043**: Thu hồi quyền MUST chặn cấp phiên chạy mới và chặn gia hạn phiên, nhưng MUST NOT
  ngắt phiên đang còn hiệu lực.
- **FR-044**: Publisher MUST NOT thao tác được trên lời mời hay quyền thuộc sản phẩm của người
  khác, và phản hồi MUST NOT tiết lộ sự tồn tại của bản ghi đó.

#### Thư viện và thực thi bản dùng thử

- **FR-045**: Hệ thống MUST cung cấp một danh sách bản dùng thử riêng cho người dùng, tách khỏi
  thư viện sản phẩm đã mua.
- **FR-046**: Danh sách bản dùng thử MUST trả về định danh sản phẩm, bản dùng thử hiện hành, số
  hiệu phiên bản, dấu vân tay và kích thước gói, phiên bản Launcher/Runtime tối thiểu, cùng
  thông tin hiển thị.
- **FR-047**: Thư viện sản phẩm đã mua MUST giữ nguyên hành vi hiện tại và MUST NOT hiển thị
  bản dùng thử.
- **FR-048**: Hệ thống MUST kiểm tra lại quyền kênh riêng tư tại cả thời điểm cho tải gói và
  thời điểm cấp phiên chạy.
- **FR-049**: Sản phẩm ở trạng thái nháp MUST vẫn truy cập được qua kênh riêng tư, dù trạng thái
  đó loại nó khỏi mọi đường công khai.
- **FR-049a**: Khi publisher dựng bản dùng thử mới, danh sách bản dùng thử của người đã được
  cấp quyền MUST tự phản ánh bản mới mà không cần gửi lại lời mời hay cấp lại quyền.
- **FR-049b**: Publisher MUST thấy, tải và chạy được bản dùng thử của sản phẩm mình dựa trên
  quan hệ sở hữu, không cần bất kỳ bản ghi quyền nào. Đường truy cập này MUST được kiểm tra
  độc lập ở cả danh sách bản dùng thử, cửa tải gói và bước cấp phiên chạy.
- **FR-049c**: Đường truy cập chủ sở hữu MUST chỉ áp dụng cho sản phẩm thuộc chính publisher
  đó, và MUST NOT cho phép xem hay tải bản dùng thử của publisher khác.

#### Thư báo kết quả dựng bản

- **FR-050**: Hệ thống MUST gửi thư cho publisher khi lượt dựng riêng tư thất bại vì workflow
  sai, kèm danh sách lỗi đủ để sửa.
- **FR-051**: Hệ thống MUST NOT gửi thư cho lỗi hạ tầng khi quét. Hạ tầng hàng đợi không cho
  handler biết nó đang ở lượt thử thứ mấy, nên không có cách nào gửi "chỉ sau khi hết lượt" mà
  không sửa hạ tầng đó. Trạng thái lỗi vẫn đọc được qua route theo dõi tiến độ (FR-017).
- **FR-052**: Hệ thống MUST gửi thư cho publisher khi khâu đóng gói hoặc phát hành thất bại
  không cứu được.
- **FR-053**: Hệ thống MUST gửi thư cho publisher khi bản dùng thử phát hành thành công, kèm
  số hiệu phiên bản.
- **FR-054**: Hệ thống MUST đảm bảo một lượt dựng chỉ sinh ra tối đa một thư cho mỗi loại kết
  quả, kể cả khi thông điệp bị giao lại nhiều lần.
- **FR-055**: Thư báo MUST NOT chứa khoá nội dung, thông tin xác thực, hay dữ liệu workflow thô.
- **FR-056**: Lượt dựng công khai MUST NOT phát sinh thư mới nào so với hiện nay.

#### Không gây hồi quy

- **FR-057**: Toàn bộ hành vi hiện có của luồng công khai — tạo lượt dựng, quét, admin duyệt,
  đóng gói, mua hàng, đối soát, tải gói, cấp phiên chạy — MUST giữ nguyên không đổi.
- **FR-058**: Mọi route mới MUST có bản ghi phân quyền tương ứng được seed trong cùng thay đổi,
  theo Nguyên tắc II của constitution.
- **FR-059**: Thay đổi cấu trúc dữ liệu MUST áp dụng sạch được trên cơ sở dữ liệu rỗng và
  MUST NOT làm hỏng dữ liệu đang có trên production.

### Key Entities

- **Lượt dựng (Submission)**: thêm thuộc tính *loại* — công khai hoặc riêng tư. Dữ liệu đang có
  mặc định là công khai. Loại quyết định có cần admin duyệt hay không và mức độ bắt buộc của
  thông tin sản phẩm.
- **Bản phát hành (ProductRelease)**: thêm thuộc tính *loại* tương ứng với loại lượt dựng. Bản
  riêng tư không bao giờ trở thành bản công khai hiện hành.
- **Sản phẩm (Product)**: thêm *con trỏ bản dùng thử hiện hành*, độc lập với con trỏ bản công
  khai đang có.
- **Quyền truy cập (Entitlement)**: thêm *kênh* (công khai / riêng tư) và một nguồn cấp mới
  dành cho chia sẻ riêng tư. Khoá duy nhất mở rộng để một người giữ song song hai kênh.
- **Lời mời (Invitation)**: bản ghi mới — người gửi, người nhận, sản phẩm, mốc bắt đầu, mốc kết
  thúc, trạng thái (đang chờ / đã chấp nhận / đã huỷ), thời điểm tạo và thời điểm chấp nhận.
  Mỗi cặp (người nhận, sản phẩm) tối đa một bản ghi đang chờ.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Publisher chia sẻ được bản dựng cho một người cụ thể trong **dưới 2 phút thao
  tác**, không phải điền mô tả sản phẩm, không phải đặt giá, không phải chờ ai duyệt.
- **SC-002**: Thời gian từ lúc bấm Build tới lúc bản dùng thử sẵn sàng **không dài hơn** thời
  gian của một lượt dựng công khai cùng workflow quá **20%**. Mốc so sánh là thời gian đo được
  của chính luồng công khai trên cùng môi trường, đo tại thời điểm nghiệm thu — spec không đặt
  con số tuyệt đối vì luồng công khai hiện chưa có mốc đã công bố.
- **SC-003**: **100% lượt dựng thất bại vì workflow sai hoặc vì đóng gói hỏng** sinh ra đúng
  một thư báo tới publisher, và **0 thư trùng** khi thông điệp bị giao lại. Thất bại vì lỗi hạ
  tầng khi quét **không** sinh thư (FR-051); trạng thái của nó đọc qua route theo dõi tiến độ.
- **SC-004**: Người được mời hoàn tất từ lúc mở thư tới lúc chạy được bản dùng thử trong
  **dưới 5 phút**, không cần thao tác thanh toán nào.
- **SC-005**: **0 trường hợp** quyền dùng thử bị tính thành lượt mua trong báo cáo doanh thu,
  thống kê quản trị hoặc đối soát với publisher.
- **SC-006**: **0 trường hợp** một người chỉ có quyền dùng thử tải hoặc chạy được bản công
  khai của cùng sản phẩm, và ngược lại.
- **SC-007**: **0 trường hợp** quyền đã mua của một người bị mất hoặc bị đổi hạn do họ nhận
  thêm một lời mời dùng thử.
- **SC-008**: Một lượt dựng thất bại **không bao giờ** làm mất bản dùng thử đang dùng được —
  kiểm chứng bằng kịch bản hỏng ở từng khâu.
- **SC-009**: Toàn bộ kịch bản của luồng công khai đang có **vẫn pass 100%** sau thay đổi.
- **SC-010**: Dung lượng lưu trữ cho mỗi sản phẩm có bản dùng thử **không tăng theo số lần
  dựng** — chỉ gói của bản hiện hành còn tồn tại.

---

## Assumptions

- **Chủ dự án đã là publisher.** Mọi dự án trong hệ thống đều thuộc một tài khoản publisher,
  nên không có tình huống "người chưa là publisher muốn dựng bản dùng thử". Dựng bản dùng thử
  đòi tài khoản publisher đang hoạt động, dùng đúng quy tắc hiện hành.
- **Một dự án tương ứng đúng một sản phẩm.** Đây là quan hệ đã cố định trong hệ thống, không
  cần giải lại bài toán ánh xạ.
- **Không chia sẻ mã nguồn.** Chấp nhận lời mời chỉ cho quyền *chạy* bản dùng thử. Người được
  mời không xem, không sửa, không sao chép được workflow.
- **Không có giao dịch tiền.** Toàn bộ luồng này không tạo đơn hàng, không ghi bút toán ví,
  không phát sinh hoa hồng hay đối soát.
- **Studio và Launcher nằm ngoài phạm vi code của spec này.** Spec chỉ định nghĩa hợp đồng API
  mà hai phía đó cần; phần giao diện và lưu trữ cục bộ ở Launcher sẽ làm ở công việc riêng.
- **Gửi thư dùng hạ tầng thư giao dịch đang có**, kèm cơ chế chống gửi trùng đã có sẵn.
- **Số lượng ở quy mô nhỏ.** Mỗi publisher chia sẻ cho vài người, không phải vài nghìn, nên
  không cần hàng đợi gửi thư riêng hay phân trang nặng.
- **Mốc thời gian tuyệt đối là lựa chọn có chủ đích.** Hệ quả "chấp nhận muộn thì mất phần đã
  trôi" đã được cân nhắc và chấp nhận, đổi lấy việc publisher nhìn thấy đúng ngày hết hạn
  ngay lúc gửi.
- **Tự động đặt con trỏ bản dùng thử là hành vi MỚI, không phải sao chép kênh công khai.**
  Kênh công khai tách rời hai việc: dây chuyền chỉ phát hành, rồi một hành động riêng của con
  người mới chọn bản hiện hành. Kênh riêng tư gộp hai việc vào một để publisher bấm Build một
  lần là xong. Đổi lại phải tự viết chốt chặn chống đẩy con trỏ lùi (FR-018a), thứ kênh công
  khai không cần vì nó không tự đặt con trỏ ([R17](./research.md)).
- **Quyền chủ sở hữu là một đường truy cập riêng, không phải một bản ghi quyền.** Publisher
  chạy được bản dùng thử của mình nhờ quan hệ sở hữu sản phẩm, nên thư viện bản dùng thử và
  cửa tải gói đều cần một nhánh dành cho chủ sở hữu bên cạnh nhánh dựa trên quyền được cấp.
  Đây là chi phí phát sinh đã biết của quyết định này.

---

## Rủi ro đã biết

| Rủi ro | Mức | Ghi chú |
|---|---|---|
| **Đổi khoá duy nhất của bảng quyền trên dữ liệu thật.** Mọi chỗ đang giả định "một người một sản phẩm một bản ghi" đều có thể sai lặng lẽ: mua hàng, thư viện, cấp phiên chạy, đối soát, báo cáo quản trị. | **Cao** | Đây là phần tốn công nhất và nguy hiểm nhất. Phải rà từng nơi đọc quyền thành **các công việc riêng**, không trộn vào công việc tính năng. Lỗi ở đây không làm sập, nó làm **sai tiền**. |
| **Tự chấp nhận lượt dựng riêng tư đi qua đúng đoạn code đang phục vụ luồng công khai.** Sửa nhầm nhánh là bỏ mất bước admin duyệt của chợ. | **Cao** | Phải có kịch bản kiểm thử khẳng định lượt dựng công khai *vẫn* dừng lại chờ duyệt. |
| **Kiểm tra kênh ở bước cấp phiên chạy.** Chỗ này hiện nhận định danh bản phát hành từ phía gọi và chỉ kiểm tra quyền theo sản phẩm. Thêm điều kiện sai chỗ có thể chặn nhầm người đã mua. | **Cao** | Cần kịch bản cho cả bốn tổ hợp: quyền công khai × bản công khai, quyền công khai × bản dùng thử, quyền riêng tư × bản dùng thử, quyền riêng tư × bản công khai. |
| **Nới điều kiện thông tin sản phẩm.** Dùng chung hàm dựng ảnh chụp sản phẩm với luồng công khai; nới nhầm là chợ nhận được sản phẩm thiếu mô tả. | Trung bình | Phải tách nhánh theo loại ngay trong hàm đó, và có kịch bản khẳng định nhánh công khai vẫn từ chối. |
| **Chỉ bản dùng thử hiện hành mới chạy được.** Người đang chạy bản cũ sẽ bị từ chối khi xin phiên mới ngay sau khi publisher dựng bản mới. | Trung bình | Là hành vi đã chốt, không phải lỗi. Thông báo phía Launcher cần nói rõ "đã có bản mới" thay vì báo lỗi quyền chung chung. |
| **Thu hồi tệp gói bản cũ.** Xoá nhầm tệp của bản công khai hoặc của bản đang có người tải. | Trung bình | Chỉ xoá khi đã xác minh bản đó là riêng tư, không phải bản hiện hành, và tệp không dùng chung. Ghi lại định danh tệp trước khi xoá. |
| **Bất biến "phải chạy bước hậu-quét cả khi quét đã xong trước đó" sống trong một câu điều kiện**, không trong cấu trúc dữ liệu. Người sau dọn dẹp rất dễ bỏ nhánh đó, và lượt dựng riêng tư sẽ kẹt ở trạng thái đã chấp nhận **lặng lẽ** — không có admin chờ duyệt để lộ ra. | **Cao** | Đây là điểm yếu cấu trúc của quyết định #1. Trả giá bằng một ca kiểm thử **bắt buộc** mô phỏng giao lại sau khi quét đã chung cuộc, cộng bình luận tại chỗ nói rõ điều gì hỏng nếu bỏ nhánh. |
| **Con trỏ bản dùng thử có thể bị đẩy lùi** khi hai lượt dựng cùng sống. Kênh công khai không gặp vì nó không tự đặt con trỏ. | Trung bình | Chốt chặn so số thứ tự lượt dựng dưới khoá sản phẩm. Repo có sẵn đúng công cụ nhưng là code chết chưa ai nối. |
| **Quét lỗi hạ tầng khoá publisher khỏi chức năng dựng bản.** | Trung bình | Ô chờ của kênh riêng tư chỉ tính khi quét còn sống. Nhánh công khai giữ nguyên. |
| **Thư báo gửi từ tiến trình xử lý nền.** Tiến trình này không có móc nối sẵn cho "đã hết lượt thử lại", và cũng không cho handler biết nó ở lượt thứ mấy. | Thấp | Gửi thư từ phía dịch vụ nghiệp vụ, không sửa hạ tầng hàng đợi. Bỏ hẳn loại thư cần biết lượt thử. Chống trùng bằng khoá chống lặp. |
| **Số hiệu phiên bản dùng chung không gian tên với bản công khai.** | Thấp | Đã xử lý bằng hậu tố đánh dấu bản thử; không đụng ràng buộc đang chạy. |

---

## Out of Scope

- **Giao diện Studio và Launcher.** Spec này chỉ định nghĩa hợp đồng API. Màn hình danh sách
  lời mời, mục thư viện bản dùng thử, lưu trữ gói cục bộ và phát hiện bản cập nhật ở Launcher
  sẽ là công việc riêng.
- **Chia sẻ mã nguồn hay quyền chỉnh sửa workflow.** Lời mời chỉ cho quyền chạy.
- **Lời mời tự hết hạn.** Lời mời đang chờ sống tới khi được chấp nhận hoặc bị huỷ.
- **Mời người chưa có tài khoản.** Không có luồng "mời rồi tự gắn khi người đó đăng ký".
- **Ngắt phiên đang chạy khi thu hồi quyền.** Phiên để hết hạn tự nhiên.
- **Xoá hẳn bản ghi phát hành cũ.** Chỉ thu hồi tệp; bản ghi giữ lại làm lịch sử.
- **Nhiều bản dùng thử song song trên một sản phẩm.** Mỗi sản phẩm đúng một bản dùng thử hiện
  hành.
- **Thống kê, báo cáo riêng cho kênh dùng thử.** Chỉ cần đảm bảo nó không lẫn vào số liệu công
  khai.
- **Giới hạn số người được mời.** Không đặt hạn mức ở phiên bản này.
