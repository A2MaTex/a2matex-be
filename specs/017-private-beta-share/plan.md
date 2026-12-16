# Implementation Plan: Chia sẻ bản dùng thử riêng tư (private beta)

**Branch**: `feat/private-beta-share` (**chưa tạo** — xem Ghi chú về nhánh) | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/017-private-beta-share/spec.md`

## Summary

Thêm một **kênh phát hành thứ hai** đi qua đúng dây chuyền dựng bản đang chạy, khác đúng một
điểm: bản riêng tư quét sạch lỗi thì tự được chấp nhận thay vì chờ admin duyệt. Publisher mời
người khác bằng email kèm khoảng thời gian truy cập; người nhận chấp nhận và chạy bản đó qua
Launcher.

**Không thêm chủ đề Kafka, không thêm handler, không thêm bảng theo dõi công việc.** Quyết định
#1 của spec đã bỏ kiến trúc điều phối tuần tự mà tài liệu nguồn đề xuất.

Phần tốn công nhất **không phải tính năng mới**. Nó là một dòng SQL thô trong đường mua hàng:

```sql
-- entitlement.repo.ts:372, trong insertFromOrder
ON CONFLICT ("customerId", "productId") DO UPDATE
```

Đổi khoá duy nhất của `Entitlement` thành ba cột làm mệnh đề này không còn khớp ràng buộc nào.
PostgreSQL ném lỗi **lúc chạy**, không lúc biên dịch, không lúc dựng ảnh, không lúc khởi động —
đúng lúc có người trả tiền. Rà toàn repo cho ra **29 file** chạm `Entitlement`; đúng **một** chỗ
gãy lúc biên dịch, **bảy** chỗ SQL thô gãy lặng lẽ — 6 trong `entitlement.repo.ts`, 1 trong
`launcher.repo.ts` ([R3](./research.md)).

Ba cái bẫy khác đã **chạy thật** trong phiên lập plan, không suy luận:

1. **`0.0.1-beta.1` trượt regex semver của repo** ([R1](./research.md)). Quyết định #6 chọn hậu
   tố `-beta.N`, nhưng `STRICT_SEMANTIC_VERSION_PATTERN` chỉ nhận ba số. Mọi lượt dựng riêng tư
   sẽ bị từ chối ngay ở bước xác thực. Đã đưa lại chủ repo → thêm pattern riêng cho luồng riêng
   tư, pattern dùng chung giữ nguyên.
2. **Ảnh chụp sản phẩm bắt buộc `slug`, và tên tệp gói ghép từ `slug`** ([R2](./research.md)).
   Quyết định #4 nói "slug để null" → tệp giao cho người dùng sẽ tên là
   `null-0.0.1-beta.1.a2m`. Đã đưa lại chủ repo → tên tệp bản dùng thử ghép từ định danh sản
   phẩm.
3. **Module quét cố ý không phụ thuộc queue** ([R5](./research.md)). Chỗ móc "tự chấp nhận"
   phải nằm ở tầng handler, không nhét vào `SubmissionScanService`.

Và một cái bẫy thứ tư cùng dạng đã được **loại trừ** bằng cách đọc thân hàm thay vì đoán: giao
dịch phát hành **có** chấp nhận sản phẩm ở trạng thái nháp, tường minh, kèm ghi chú giải thích
đúng tình huống "bản phát hành đầu tiên" ([R13](./research.md)). Nếu nó đòi trạng thái hoạt
động, mọi lượt dựng riêng tư sẽ chết ở bước cuối — sau khi đã quét, đóng gói và tải lên xong.
Quyết định #4 chạy được, không phải sửa gì.

Cùng chỗ đó lộ ra một hệ quả: đường chấp nhận lời mời **không dùng lại được**
`EntitlementService.grant()`, vì phương thức đó từ chối sản phẩm không ở trạng thái hoạt động.
Ràng buộc ấy là luật của đường admin cấp bù, không phải luật chung.

### Hai thứ bổ sung sau khi đối chiếu tài liệu v3 (2026-12-16)

`docs/a2matex-share-project-implementation-v3.md` được viết độc lập và bắt được **một lỗ hổng
thật** mà bản plan đầu bỏ sót:

5. **Build riêng tư chiếm slot phiên bản nháp của luồng công khai** ([R14](./research.md)).
   `WorkflowRevision` có `@@unique([projectId, sourceDraftVersion])` và `createFromDraft` luôn
   tạo mới. Nên: build beta từ draft 12 → test thấy ổn → submit chính draft 12 đó lên chợ →
   **gãy**. Đó đúng là luồng tự nhiên nhất của chính tính năng này. Bản đầu chỉ tách
   `findOpenSubmission` ([R6](./research.md)), tưởng thế là đủ — ô chờ bị chiếm sớm hơn một bậc.
   Chủ repo chốt: thêm `type` vào `WorkflowRevision`, đổi khoá thành chỉ mục bộ phận chỉ áp cho
   kênh công khai. **Đo được: không truy vấn nào dùng khoá cũ làm bộ chọn tra cứu** (0/21 vị
   trí), nên phạm vi hẹp hơn nhiều so với v3 ngụ ý.
6. **`Entitlement_granted_by_check` ép `grantedById` phải rỗng** ([R15](./research.md)). Ràng
   buộc là tương đương hai chiều, nên ghi người gửi vào trường đó — việc rất tự nhiên — sẽ hỏng
   **lúc chạy**. Để `NULL`, lưu người gửi trong `grantSnapshot`.

### Hai thứ tìm được khi ép thử lựa chọn kiến trúc (2026-12-16)

Soi lại kịch bản hai lượt dựng song song, không phải để bảo vệ quyết định #1 mà để tìm chỗ nó
gãy:

7. **Luồng công khai KHÔNG tự đặt con trỏ phát hành** ([R17](./research.md)). `setCurrentRelease`
   chỉ được gọi từ đường quản lý thủ công; giao dịch dựng bản chỉ đánh dấu `PUBLISHED`. Nên việc
   kênh riêng tư tự đặt `betaReleaseId` là **hành vi mới**, không phải mirror — bản plan đầu mô
   tả sai chỗ này. Hệ quả thật: `APPROVED` không nằm trong các trạng thái "đang mở", nên hai
   lượt dựng riêng tư cùng sống được, và lượt cũ về đích muộn sẽ **đẩy con trỏ lùi**. FR-018
   tuyên bố đã xử lý mà chưa — nay thêm FR-018a/FR-018b. Repo có sẵn `getCurrentReleaseNumber`
   và cột `submissionNumber` trong `lockBuildingForPublication` đúng cho việc này, nhưng là
   **code chết chưa ai nối**. Kiến trúc orchestrator **không** giải quyết miễn phí — v3 KL-01
   thừa nhận thẳng là chọn sống chung.
8. **Bất biến `ALREADY_DONE` là điểm yếu cấu trúc của quyết định #1** ([R18](./research.md)).
   Nó sống trong một câu điều kiện chứ không trong một cấu trúc dữ liệu, và `ALREADY_DONE` đọc
   tự nhiên là "xong rồi, khỏi làm gì". Người sau dọn dẹp handler rất dễ bỏ nhánh đó, và lượt
   dựng riêng tư sẽ nằm vĩnh viễn ở `APPROVED` **lặng lẽ**. Orchestrator biến nó thành máy
   trạng thái nên bền hơn trước thời gian — đây là ưu thế thật của hướng đã loại. Trả giá bằng
   một ca kiểm thử bắt buộc + bình luận tại chỗ, rẻ hơn nhiều so với dựng orchestrator.

Ba mục khác của v3 đã kiểm và **không sinh việc**: `report` đọc `hasPaidOrder` trên bảng `Order`
chứ không đọc `Entitlement` (tên biến `hasEntitlement` gây hiểu nhầm);
`getNextSubmissionNumber` vốn đã đếm mọi loại; `ExecutionLease` FK chặn xoá đã được xử lý ở
[R8](./research.md). Những khác biệt còn lại giữa v3 và spec này là **quyết định đã chốt khác
đi** (kiến trúc, hạn quyền, thu hồi, cách đánh số phiên bản, cách dọn bản cũ), không phải thiếu
sót — v3 viết trước khi các quyết định đó tồn tại.

**Mọi khẳng định về PostgreSQL đã được đo thật** ngày 2026-12-16 trên PostgreSQL 17.12, khớp
phiên bản production ([research.md](./research.md) mục Tổng kết phép đo). Cổng chặn đã gỡ.

Phép đo xác nhận cả bốn khẳng định (R3, R4, R14, R15) và diễn tập đủ thứ tự migration
`Entitlement` trên bảng có sẵn dữ liệu. Nó cũng tìm ra **một thứ không bản thiết kế nào trước
đó có**: giá trị thêm vào một enum **đang có** không dùng được trong cùng transaction
(`ERROR: unsafe use of new value`), trong khi enum **mới tạo** thì dùng ngay được. Vì vậy
migration tách làm **hai file** ([R20](./research.md)) — không phải vì bản hiện tại gãy, mà vì
nó chỉ an toàn một cách tình cờ.

### Bốn chỗ bản plan đầu nói sai hoặc nói thiếu

Ghi tường minh vì cả bốn đều là **tuyên bố sai**, không phải chi tiết bỏ ngỏ. Chúng lộ ra qua
hai việc: đối chiếu với `docs/a2matex-share-project-implementation-v3.md`, và ép thử chính lựa
chọn kiến trúc ở quyết định #1.

| Bản đầu nói | Thực tế | Sửa thành |
|---|---|---|
| Hai kênh độc lập, chỉ cần tách ô chờ | Ô chờ bị chiếm sớm hơn một bậc, ở `WorkflowRevision` ([R14](./research.md)) | FR-008a/b + `type` cho bản đông cứng |
| Tự đặt con trỏ là sao chép kênh công khai | Kênh công khai **không** tự đặt con trỏ; đây là hành vi mới và nó cho phép con trỏ lùi ([R17](./research.md)) | FR-018a/b + nối chốt chặn so số thứ tự |
| Ô chờ chỉ cần phân biệt theo loại | Quét chết vì hạ tầng vẫn chiếm ô chờ, khoá publisher, không có admin gỡ ([R6](./research.md)) | FR-008c/d |
| Handler biết nó ở lượt thử nào | `ConsumedMessage` không có trường đó ([R7](./research.md)) | Bỏ mẫu thư lỗi hạ tầng, còn 3 |
| Nguồn sinh số hiệu `beta.N` bỏ ngỏ | Đếm bản phát hành thì **va chạm** — chúng được tạo ở tiến trình nền ngoài mọi khoá ([R19](./research.md)) | FR-007a/b — sinh từ số thứ tự lượt dựng |

Mục cuối là hệ quả trực tiếp của FR-018a: ngay khi thừa nhận hai lượt dựng có thể cùng sống,
mọi đại lượng sinh **ngoài khoá** đều thành chỗ va chạm. `Submission.number` được cấp trong
giao dịch tạo lượt dựng dưới khoá sản phẩm, nên nó an toàn — và nó **cũng** là khoá so sánh của
chốt chặn chống lùi con trỏ (FR-018b). Một nguồn sự thật cho cả hai quy tắc.

## Technical Context

**Language/Version**: TypeScript trên Node 24, NestJS 11, ESM

**Primary Dependencies**: `nestjs-zod`, `zod` v4, Prisma 7.10.1, `resend`. **Không thêm
dependency nào.**

**Storage**: PostgreSQL 17 + R2. **1 migration**, gồm 5 bảng sửa, 1 bảng thêm, 2 enum thêm, 1
enum mở rộng, và **2 khoá duy nhất bị thay** ([data-model.md](./data-model.md)). Hai khoá đó
không cùng mức rủi ro: khoá của `WorkflowRevision` thuần tuý là ràng buộc (0/21 vị trí dùng nó
làm bộ chọn), còn khoá của `Entitlement` vừa là ràng buộc vừa là bộ chọn của 7 câu lệnh — chỗ
sau mới cần quy trình cẩn thận.

**Testing**: vitest. Mọi file test chạm model của tính năng này **bắt buộc**
`vi.mock('.../system.constant.ts')`: `config.ts` gọi `process.exit(1)` khi thiếu `.env`, nên
thiếu mock là **chết cả file test** trên CI, không phải trượt một ca ([R12](./research.md)).
Test chạm cơ sở dữ liệu đặt tên `*.local.spec.ts`. Nghiệm thu hành vi chạy trên bản `dist`:
`start:dev` dùng `tsx`, không phát sinh siêu dữ liệu decorator nên **DTO không được xác thực**.

**Target Platform**: Linux container, deploy khi merge vào `staging`. Tính năng chạy trên **hai
tiến trình**: API và consumer. Thư báo kết quả dựng bản gửi từ tiến trình consumer — đã xác
minh `ConsumerModule` import `SharedModule`, và `SharedModule` export `EmailService`
([R7](./research.md)).

**Project Type**: Web service (REST API đơn khối) + tiến trình consumer

**Performance Goals**: không mục tiêu riêng. Thư viện bản dùng thử là **một truy vấn mới**, không
sửa truy vấn công khai. Số lượt truy vấn của mọi đường công khai **giữ nguyên**.

**Constraints**:

- Đường công khai **không được đụng tới** — và phải giữ ở cả ba tầng: SQL thì truy vấn thư viện
  bản dùng thử viết **riêng**, không sửa `listForCustomer`; Zod thì nhánh `PUBLIC` của
  `buildProductSnapshot` giữ nguyên từng ký tự; luồng thì submit công khai **vẫn dừng chờ admin
  duyệt** và phải có ca kiểm chứng minh
- `STRICT_SEMANTIC_VERSION_PATTERN`, `unique([productId, version])`, `KafkaProvider`, chủ đề và
  handler Kafka: **không đổi**
- `Entitlement.channel` là `NOT NULL` — giá trị rỗng trong khoá duy nhất làm chính ràng buộc đó
  biến mất mà không câu lệnh nào báo ([R4](./research.md))
- Thứ tự trong migration `Entitlement`: thêm cột **trước**, bỏ khoá cũ **sau** — đảo thứ tự tạo
  ra cửa sổ mất ràng buộc ngay giữa lúc deploy
- Mỗi route mới kèm seed phân quyền trong **cùng** thay đổi, và phải xoá cache role-permission
  sau khi seed
- Ô chờ của kênh riêng tư chỉ tính khi quét **còn sống**; lượt chết vì lỗi hạ tầng không được
  khoá publisher ([R6](./research.md)). Nhánh công khai giữ nguyên từng ký tự
- Con trỏ bản dùng thử **không được lùi** khi hai lượt dựng cùng sống ([R17](./research.md))

**Scale/Scope**: 9 route (8 permission mới), 1 migration, 1 module mới, ~8 file nguồn sẵn có
phải sửa, **3 mẫu thư**. **Không file nào bị xoá.**

**Không còn `NEEDS CLARIFICATION` nào.** Mười lăm quyết định chốt ở phiên 2026-12-15 vòng 1;
hai quyết định vòng 2 (quyền chủ sở hữu, mời sớm); hai vòng 3 (pattern phiên bản, nguồn tên
tệp — phát sinh từ R1 và R2); hai vòng 4 (phân loại kênh cho bản đông cứng workflow, thời điểm
xoá tệp — phát sinh từ đối chiếu tài liệu v3); hai vòng 5 (lượt quét chết không chiếm ô chờ,
bỏ thư lỗi hạ tầng — phát sinh từ soi kịch bản dựng bản hỏng). **Mười chín quyết định.**

## Constitution Check

*GATE: phải qua trước Phase 0. Kiểm lại sau Phase 1.*

| Nguyên tắc | Kết quả | Căn cứ |
|---|---|---|
| **I. Ranh giới xác thực bằng Zod** | ✅ Qua | Thân yêu cầu riêng tư có schema riêng, DTO sinh từ chính schema đó qua `createZodDto`. Trường chỉ dành cho luồng công khai bị **từ chối** chứ không bỏ qua lặng lẽ — một trường bị bỏ qua lặng lẽ là một trường publisher tưởng đã đặt được. |
| **II. Route nào, Permission nào** | ⚠️ Qua **có điều kiện** | 8 permission mới. Seed phải nằm **trong cùng** thay đổi (FR-058) và phải xoá cache sau seed, nếu không route trả 403 cho tất cả kể cả admin — bug đã xảy ra thật. Permission trùng path là **cặp scope** (NULL vs OWN); luôn `SELECT` cột `scope` trước khi đụng bảng. [quickstart](./quickstart.md) Bước 12. |
| **III. Migration đi trước** | ⚠️ Qua **có điều kiện** | 1 migration, nhưng chứa thao tác **thay khoá duy nhất trên bảng có dữ liệu thật**. Thứ tự bắt buộc ở [data-model.md](./data-model.md) mục 5. `migrate deploy` có thể báo "up to date" khi cơ sở dữ liệu thiếu cột — chỉ `migrate diff` phát hiện được ([quickstart](./quickstart.md) Bước 3). |
| **IV. Cổng chất lượng** | ✅ Qua | `lint` + `test` + `build` ở Bước 10 quickstart. Không `--no-verify`. Thêm một cổng riêng của tính năng này: Bước 4 kiểm đường mua hàng chưa gãy, chạy **trước** mọi công việc tính năng. |
| **V. Quyết định rõ ràng** | ✅ Qua | Không phải thay đổi hạ tầng, nhưng đi đúng quy trình spec-kit. **19 quyết định** ghi ở mục Clarifications của spec, không cái nào tự quyết thay chủ repo. Vòng 2 của spec chính là sửa hai vi phạm nguyên tắc này; vòng 3 sửa hai cái nữa phát sinh từ R1/R2. |
| **VI. Đơn giản / YAGNI** | ✅ Qua | Quyết định #1 **bỏ** toàn bộ kiến trúc điều phối mà tài liệu nguồn đề xuất: không bảng theo dõi công việc, không claim/lease/fencing, không bộ khôi phục định kỳ, không chủ đề Kafka mới. Dùng một enum `ReleaseChannel` chung thay vì ba enum riêng. **Từ chối** thêm khoá ngoại từ `Invitation` sang `Entitlement` ([data-model.md](./data-model.md) mục 6) và **từ chối** ràng buộc kiểm tra cho quan hệ `grantSource`/`channel` (mục 5). |
| **Security & Secrets** | ✅ Qua | Không secret mới. Thư **không** chứa khoá nội dung, thông tin xác thực, workflow thô, hay email người được mời (FR-055). Phản hồi tạo lời mời **không** trả email — trả lại nó biến route thành máy dò tài khoản; route này cũng cần giới hạn tần suất. `404` thay vì `403` cho lời mời của người khác, để không xác nhận bản ghi có thật. |
| **Development Workflow** | ✅ Qua | Module mới theo quy ước `src/routes/<name>/`. Prettier + oxlint như thường lệ. Deploy khi merge `staging` như mọi tính năng khác. |

**Vi phạm cần biện minh: không có.** Mục Complexity Tracking để trống.

Hai dấu ⚠️ không phải vi phạm — chúng là nguyên tắc **có áp dụng và có chi phí**, ghi ra để
`/speckit-tasks` sinh công việc tương ứng thay vì bỏ sót.

### Kiểm lại sau Phase 1

Thiết kế Phase 1 **không** sinh thêm tầng, bảng, dependency hay tiến trình nào so với lúc kiểm
trước. **Kết quả không đổi: 8/8 qua.**

Ba điều chỉnh phát sinh từ Phase 0, tất cả đều **thu hẹp** phạm vi chứ không mở rộng:

1. **R5 đổi chỗ móc tự chấp nhận** từ `SubmissionScanService` sang tầng handler, sau khi đọc
   được ghi chú thiết kế của `submission-scan.module.ts`. Thiết kế ban đầu sẽ phá ranh giới mà
   module đó cố ý dựng lên. Phục vụ Nguyên tắc VI.
2. **R10 phát hiện FR-043 chạy miễn phí**: `evaluateUsage` sẵn có đã từ chối quyền bị thu hồi,
   nên "chặn cấp phiên mới" không phải viết gì thêm, và "không ngắt phiên đang chạy" cũng miễn
   phí vì không có cơ chế ngắt nào tồn tại.
3. **R11 phát hiện một cửa rộng sẵn có** trong `assertPackageFileAccess` (cho qua mọi caller có
   scope khác `null`, tức mọi publisher). Không sửa nhánh công khai — ngoài phạm vi và sửa là
   đổi hành vi đang chạy. Thêm nhánh riêng **đứng trước** cho gói riêng tư.
4. **Nhóm C của R3 làm hẹp phạm vi kiểm toán.** Quyết định #2 của spec nêu tên
   `publisher-earning` và `admin-analytics` trong danh sách phải kiểm toán. Rà thật hai thư mục
   đó: **không có hit nào** trên `Entitlement` — chúng báo cáo dựa trên `Order` và
   `WalletTransaction`. Nghĩa là **FR-024 và SC-005 đúng miễn phí**, và hai cái tên đó
   **không sinh công việc nào**. Danh sách trong quyết định #2 được viết lúc chưa rà code.
5. **Cổng `hasActiveCustomer` phải áp theo nhánh, không áp ở đầu route.** `getProductList` hiện
   chặn ngay đầu hàm; bê nguyên cách đó sang thư viện bản dùng thử sẽ khoá publisher ra khỏi
   thư viện của chính họ nếu họ chưa từng tạo tài khoản khách hàng, làm FR-049b không thành lập.
   Nhánh `INVITATION` giữ cổng, nhánh `OWNER` bỏ qua
   ([contracts](./contracts/private-beta-api.md) mục 6).

Một điều chỉnh **sửa ở spec chứ không diễn giải lại trong plan**: SC-002 bản đầu không đo được
("95% hoàn tất trong cùng khoảng thời gian luồng công khai đang đạt") vì spec không có mốc số
nào. Đã sửa thành ngưỡng tương đối trong chính spec.

## Project Structure

### Documentation (this feature)

```text
specs/017-private-beta-share/
├── plan.md                              # File này
├── spec.md                              # Đặc tả + 19 quyết định đã chốt
├── research.md                          # Phase 0 — R1…R20, mọi mục ĐÃ ĐO
├── data-model.md                        # Phase 1 — schema, thứ tự migration, chuyển trạng thái
├── quickstart.md                        # Phase 1 — 12 bước nghiệm thu, Bước 2 đã đo xong
├── contracts/
│   └── private-beta-api.md              # Phase 1 — 9 route + 3 mẫu thư + mục "KHÔNG đổi"
├── checklists/
│   └── requirements.md                  # Kiểm chất lượng spec, 2 vòng
└── tasks.md                             # Phase 2 — /speckit-tasks sinh, KHÔNG phải plan
```

### Source Code (repository root)

```text
src/
├── routes/
│   ├── private-beta/                      # MODULE MỚI
│   │   ├── private-beta.controller.ts     # route 2, 3, 4, 5, 6, 7, 8
│   │   ├── private-beta.service.ts        # mời, chấp nhận, huỷ, thu hồi
│   │   ├── private-beta.repo.ts
│   │   ├── private-beta.model.ts          # schema Zod, pattern phiên bản riêng (R1)
│   │   ├── private-beta.dto.ts
│   │   ├── private-beta.error.ts
│   │   ├── private-beta.module.ts
│   │   └── post-scan.service.ts           # tự chấp nhận + phát thông điệp dựng + thư (R5)
│   │
│   ├── submission/                        # SỬA
│   │   ├── submission.service.ts          #   nhánh PRIVATE trong commitCreate
│   │   ├── submission.repo.ts             #   findOpenSubmission + type VÀ scanStatus (R6)
│   │   └── submission.util.ts             #   buildProductSnapshot tách nhánh (R2)
│   │
│   ├── workflow-revision/                 # SỬA (phát sinh từ R14)
│   │   ├── workflow-revision.service.ts   #   createFromDraft nhận kênh
│   │   └── workflow-revision.repo.ts      #   create() ghi type
│   │
│   ├── entitlement/                       # SỬA — PHẦN RỦI RO NHẤT (R3)
│   │   ├── entitlement.repo.ts            #   7 chỗ: 1 gãy lúc biên dịch, 6 gãy lặng lẽ
│   │   └── entitlement.service.ts         #   checkUsage / lockForAuthorization nhận channel
│   │
│   ├── launcher/                          # SỬA
│   │   ├── launcher.controller.ts         #   route 9
│   │   └── launcher.repo.ts               #   truy vấn beta RIÊNG; listForCustomer +channel PUBLIC
│   │
│   ├── execution-authorization/           # SỬA
│   │   └── execution-authorization.service.ts   # đối chiếu kênh trong resourceEligibility (R10)
│   │
│   ├── static/                            # SỬA
│   │   └── static.controller.ts           #   nhánh gói riêng tư ĐỨNG TRƯỚC nhánh cũ (R11)
│   │
│   └── product-release/                   # SỬA
│       └── services/product-release-build.service.ts
│                                          #   type PRIVATE → con trỏ beta; tên tệp (R2); thu dọn (R8)
│                                          #   chốt chặn chống lùi con trỏ — nối getCurrentReleaseNumber (R17)
│
├── consumer/handlers/
│   └── submission-scan.handler.ts         # SỬA — gọi post-scan, KỂ CẢ khi ALREADY_DONE (R5)
│
├── entities/
│   └── submission.model.ts                # SỬA — ảnh chụp tách nhánh theo loại (R2)
│
├── shared/
│   ├── constants/entitlement.constant.ts  # SỬA — thêm PRIVATE_SHARE, thêm ReleaseChannel
│   ├── services/email.service.tsx         # SỬA — 4 phương thức gửi thư
│   └── notification-templates/            # THÊM — 3 mẫu thư
│
└── seed/
    └── create-permissions.ts              # SỬA — 8 permission mới (Nguyên tắc II)

prisma/
├── schema.prisma                          # SỬA
└── migrations/<timestamp>_private_beta/   # THÊM — 1 migration, thứ tự bắt buộc
```

**Structure Decision**: một module mới `src/routes/private-beta/` theo đúng quy ước
`src/routes/<name>/` của README, cộng với các sửa đổi tại chỗ ở bảy module sẵn có. Không tạo
tầng chung mới, không gom các sửa đổi rải rác vào một "lớp tương thích" — Nguyên tắc VI.

`post-scan.service.ts` đặt trong module mới chứ không trong `submission/scan/`, vì module quét
**cố ý** không phụ thuộc queue ([R5](./research.md)) và dịch vụ này phải phát thông điệp dựng
bản.

## Thứ tự thực hiện bắt buộc

Không phải gợi ý. Đảo thứ tự hai nhóm đầu là đẩy rủi ro sang production.

```text
NHÓM 0 — ✅ XONG 2026-12-16
  └ Mọi hành vi PostgreSQL đã đo trên 17.12 (research.md, Tổng kết phép đo)
    Phát sinh: migration tách làm HAI file (R20)

NHÓM 1 — Schema + kiểm toán quyền truy cập        ← rủi ro cao nhất
  ├ migration A: chỉ ALTER TYPE ADD VALUE 'PRIVATE_SHARE'   (R20)
  ├ migration B: mọi thứ còn lại
  │   ├ Entitlement  — thêm cột TRƯỚC, bỏ khoá cũ SAU (data-model mục 5)
  │   └ WorkflowRevision → chỉ mục bộ phận PUBLIC (R14)
  │   CẢ HAI khoá duy nhất nằm trong migration B, không tách nhỏ thêm
  ├ MỖI vị trí nhóm B của R3 là MỘT công việc riêng, mỗi cái một ca kiểm chạy thật
  └ quickstart Bước 3 + 3a + 4: migration sạch trên DB rỗng,
    hai chỉ mục đúng, đường mua hàng vẫn chạy
    Chưa xanh → KHÔNG sang nhóm 2

NHÓM 2 — Dựng bản riêng tư
  ├ truyền kênh xuống createFromDraft (R14)
  ├ pattern phiên bản riêng (R1), ảnh chụp tách nhánh (R2), ô chờ theo loại (R6)
  ├ post-scan tự chấp nhận ở tầng handler (R5)
  └ con trỏ beta + tên tệp + thu dọn bản cũ (R8)
    Kiểm: quickstart 5c-bis — cùng draft dùng được cho cả hai kênh

NHÓM 3 — Lời mời và quyền truy cập
  └ module private-beta + 8 permission + seed trong CÙNG thay đổi

NHÓM 4 — Thư viện, tải gói, cấp phiên chạy
  ├ truy vấn beta riêng + nhánh chủ sở hữu (R9)
  ├ nhánh gói riêng tư đứng trước nhánh cũ (R11)
  └ đối chiếu kênh khi cấp phiên (R10) — 12 phép kiểm ở quickstart Bước 6

NHÓM 5 — Thư báo kết quả
  └ 3 mẫu (workflow sai / đóng gói hỏng / thành công)
    + chống gửi trùng bằng idempotencyKey (R7)
    KHÔNG có mẫu lỗi hạ tầng — handler không biết lượt thử thứ mấy

NHÓM 6 — Nghiệm thu
  └ quickstart Bước 9 (không hồi quy) → 10 (cổng chất lượng) → 11 (bản dist) → 12 (seed)
```

## Complexity Tracking

> Không có vi phạm constitution cần biện minh. Mục này để trống.

## Ghi chú về nhánh

Nhánh `feat/private-beta-share` **chưa được tạo**. Theo quy ước đang dùng trong repo này, việc
tạo nhánh và commit do chủ repo quyết định — plan và các tài liệu kèm theo hiện nằm untracked
trên `staging`.

Lưu ý khi tách nhánh: `specs/016-publisher-revenue-report/` và
`docs/a2matex-private-beta-implementation.md` cũng đang untracked trên `staging`. Tách nhánh
bằng `git checkout -b` sẽ mang chúng theo; nếu không muốn, xử lý trước khi tách.

**Tài liệu nguồn `docs/a2matex-private-beta-implementation.md` đã bị spec này thay thế.** Nó
đảo hai điểm lớn của tài liệu đó (bỏ điều phối KafkaJob, tách quyền theo kênh) và sửa thêm hai
chỗ không chạy được trên code hiện tại (R1, R2). Giữ tài liệu cũ làm lịch sử thì được, nhưng nó
**không còn là nguồn chốt quyết định** — theo đúng Nguyên tắc V, vai trò đó thuộc về
`specs/017-private-beta-share/`.
