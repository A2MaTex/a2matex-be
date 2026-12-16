# Research: Chia sẻ bản dùng thử riêng tư

**Spec**: [spec.md](./spec.md) · **Ngày**: 2026-12-15

Mười hai câu hỏi phải trả lời trước khi thiết kế. **Hai câu đầu phát hiện quyết định đã chốt
không chạy được trên code hiện tại** — đã đưa lại chủ repo và có phương án thay thế. Bốn câu
giữa là xương sống kiến trúc. Sáu câu cuối là những chỗ đã cắn repo này ít nhất một lần rồi.

## Ghi chú về mức độ tin cậy

Docker không chạy được trên máy phiên này và máy không có PostgreSQL nào khác
(`psql`, `pg_ctl`, `postgres` đều không tồn tại). Vì vậy mỗi mục dưới đây được gắn nhãn rõ:

| Nhãn | Nghĩa |
|---|---|
| **ĐÃ ĐO** | Chạy thật trong phiên này — Node hoặc đọc trực tiếp mã nguồn / file migration |
| **CHƯA ĐO** | Suy luận từ tài liệu PostgreSQL hoặc từ phép đo của một spec trước. **Phải đo lại trước khi implement** |

Đây là khác biệt so với [spec 015](../015-capability-warning/research.md), nơi mọi hành vi SQL
đều được chạy thật. Các mục CHƯA ĐO dưới đây đã được đưa vào `quickstart.md` thành bước đo bắt
buộc, không phải lời hứa suông.

---

## R1 — `0.0.1-beta.N` KHÔNG qua được regex phiên bản của repo

**Nhãn: ĐÃ ĐO**

Quyết định #6 của spec chọn hậu tố `-beta.N` để bản dùng thử không bao giờ đụng số hiệu bản
công khai. Nhưng `ReleaseRequestSnapshot.version` dùng `STRICT_SEMANTIC_VERSION_PATTERN` tại
`src/routes/node-catalog/node-catalog.constant.ts:105`:

```js
/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
```

Chạy thật trong phiên này:

```text
PASS  1.0.0
PASS  0.0.1
FAIL  0.0.1-beta.1     ← số hiệu mà quyết định #6 yêu cầu
FAIL  0.0.1-beta
FAIL  1.0.0-rc.1
PASS  0.0.10
```

Không phải chuyện cạnh biên: **mọi** lượt dựng riêng tư sẽ bị từ chối ngay ở bước xác thực
đầu vào, trước khi chạm tới dây chuyền. Pattern này dùng chung cho `node-catalog`,
`studio-release` và `workflow-compiler`, nên nới nó ra là nới cho cả ba nơi không liên quan.

**Quyết định** (chủ repo chốt 2026-12-15 vòng 3): thêm một pattern **chỉ dùng cho luồng riêng
tư**, giữ nguyên pattern dùng chung.

```js
// Chỉ luồng riêng tư dùng. STRICT_SEMANTIC_VERSION_PATTERN không đổi một ký tự.
/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/
```

Pattern riêng tư **từ chối** số hiệu không có hậu tố (`1.0.0` → FAIL). Đó là chủ ý: nó khiến
một bản dựng riêng tư không thể mang số hiệu trông như bản công khai, kể cả khi hàm sinh số
hiệu có lỗi.

**Phương án đã bỏ**: dùng dải `0.0.N` thuần số. Qua được regex sẵn có nhưng dùng chung không
gian tên với bản công khai — publisher phát hành `0.0.5` lên chợ là đụng `unique([productId,
version])`, đúng thứ quyết định #6 muốn tránh, và lỗi hiện ra ở **luồng công khai** chứ không
phải luồng mới.

---

## R2 — Snapshot bắt buộc `slug`, và tên tệp gói ghép từ `slug`

**Nhãn: ĐÃ ĐO**

Quyết định #4 nói "slug để null". Có **ba** chỗ cản, không phải một:

1. `src/entities/submission.model.ts` — `ProductSubmissionSnapshot.slug` là
   `z.string().min(1)`, không nullable. Ảnh chụp sẽ không parse được.
2. `src/routes/submission/submission.util.ts:43` — `buildProductSnapshot` ném
   `SubmissionProductIncompleteException` khi thiếu `slug`.
3. `src/routes/product-release/services/product-release-build.service.ts:115` — tên tệp gói
   là `` `${submission.productSnapshot.slug}-${version}.a2m` ``. Với slug rỗng, tệp giao cho
   người dùng tên là `null-0.0.1-beta.1.a2m`.

Chỗ **không** cản: cột `Product.slug` là nullable, và chỉ mục duy nhất là **chỉ mục bộ phận**
(`prisma/migrations/20261025140000_add_product/migration.sql:78`):

```sql
CREATE UNIQUE INDEX "Product_slug_idx"
ON "Product" (lower(slug))
WHERE "deletedAt" IS NULL AND slug IS NOT NULL;
```

Mệnh đề `WHERE ... slug IS NOT NULL` nghĩa là nhiều sản phẩm cùng để slug rỗng vẫn hợp lệ.
Tầng dữ liệu đã sẵn sàng; chỉ tầng Zod và tầng đặt tên tệp là chưa.

**Quyết định** (chủ repo chốt 2026-12-15 vòng 3): giữ `Product.slug` rỗng đúng như đã chốt;
tách nhánh ảnh chụp theo loại; tên tệp gói bản dùng thử ghép từ **định danh sản phẩm**.

```text
PUBLIC   slug: z.string().min(1)        ← giữ nguyên từng ký tự
PRIVATE  slug: z.string().min(1).nullable()

tên tệp  PUBLIC   <slug>-<version>.a2m          ← giữ nguyên
         PRIVATE  <productId>-<version>.a2m
```

**Phương án đã bỏ**: tự sinh một slug thật cho sản phẩm riêng tư. Không phải sửa schema ảnh
chụp, nhưng slug sinh tự động chiếm chỗ trong chỉ mục duy nhất toàn cục, và nếu sản phẩm đó
sau này lên chợ thì địa chỉ công khai mang một chuỗi rác mà publisher phải nhớ đổi bằng tay.

---

## R3 — Đổi khoá duy nhất của `Entitlement` làm gãy ĐƯỜNG MUA HÀNG, và gãy lúc chạy

**Nhãn: ĐÃ ĐO** — chạy thật trên PostgreSQL 17.12 ngày 2026-12-16

Đây là rủi ro lớn nhất của cả tính năng. Quyết định #2 đổi
`@@unique([customerId, productId])` thành `([customerId, productId, channel])`.

Rà toàn bộ mã nguồn (trừ `generated/` và test) cho ra **29 file** chạm tới `Entitlement`.
Chia làm hai nhóm theo cách chúng gãy:

### Nhóm A — gãy lúc biên dịch, TypeScript tự bắt

| Vị trí | Dạng |
|---|---|
| `entitlement.repo.ts:278` | `where: { customerId_productId: { customerId, productId } }` |

Prisma sinh lại tên khoá ghép khi schema đổi, nên dòng này **không biên dịch được** sau khi
`prisma generate` chạy. Đây là nhóm an toàn: `npm run build` chặn trước khi tới production.

### Nhóm B — KHÔNG gãy lúc biên dịch, gãy lúc chạy

| Vị trí | Dạng | Hậu quả |
|---|---|---|
| **`entitlement.repo.ts:372`** | **`ON CONFLICT ("customerId", "productId") DO UPDATE`** | **Mọi lượt mua hàng hỏng** |
| `entitlement.repo.ts:157,170` | `SELECT ... FROM "Entitlement"` thô | Trả về dòng sai kênh |
| `entitlement.repo.ts:224,250` | `UPDATE "Entitlement"` thô | Sửa nhầm dòng kênh khác |
| `entitlement.repo.ts:337` | `findUsage` SQL thô | Quyền dùng thử tính thành quyền đã mua |
| `launcher.repo.ts:64` | `FROM "Entitlement" e` | Thư viện công khai lẫn bản dùng thử |

Dòng nguy hiểm nhất là `entitlement.repo.ts:372`. PostgreSQL yêu cầu mệnh đề `ON CONFLICT`
phải khớp với một ràng buộc duy nhất **đang tồn tại**; khi khoá đổi thành ba cột, mệnh đề hai
cột không còn khớp và câu lệnh **ném lỗi lúc chạy**. Nó nằm trong `insertFromOrder` — đường
mua hàng. Không có kiểm tra tĩnh nào bắt được, và nó không hỏng khi dựng ảnh, không hỏng khi
khởi động, chỉ hỏng đúng lúc có người trả tiền.

### Nhóm C — spec nêu tên nhưng THỰC TẾ KHÔNG chạm `Entitlement`

Quyết định #2 của spec liệt kê danh sách phải kiểm toán, trong đó có `publisher-earning` và
`admin-analytics`. Rà thật hai thư mục đó:

```bash
grep -rn 'Entitlement\|entitlement' --include="*.ts" \
  src/routes/publisher-earning/ src/routes/admin-analytics/
# → KHÔNG CÓ HIT NÀO
```

**Nhãn: ĐÃ ĐO.** Hai module này báo cáo dựa trên `Order` và `WalletTransaction`, không đọc
`Entitlement`. Nghĩa là **FR-024 và SC-005 đúng miễn phí**: quyền dùng thử không thể lọt vào
đối soát doanh thu hay thống kê quản trị, vì chúng không nhìn vào bảng đó.

Tài liệu v3 §7.3 nêu thêm một mục cùng nhóm: *"Purchased-product report eligibility — Private
access alone does not satisfy it."* Kiểm lại `report.service.ts:117-118`:

```ts
const hasEntitlement =
  productId === null ? null : await this.reports.hasPaidOrder(reporterId, productId);
```

Tên biến là `hasEntitlement` nhưng nguồn đọc là `hasPaidOrder`, và
`report.repo.ts:191-195` truy vấn bảng `Order` với `status: 'PAID'` — **không chạm
`Entitlement`**. Quyền dùng thử không làm ai đủ điều kiện gửi báo cáo. Mối lo của v3 đúng chỗ
nhưng chỗ đó đã an toàn sẵn; chỉ có tên biến gây hiểu nhầm, và đổi tên nó nằm ngoài phạm vi.

Đây là phát hiện làm **hẹp** phạm vi, không phải chỗ bỏ sót. Danh sách trong quyết định #2 được
viết lúc chưa rà code; hai cái tên đó không sinh ra công việc nào. Bước 9 của
[quickstart](./quickstart.md) vẫn giữ dòng kiểm chứng để khẳng định bằng dữ liệu chứ không chỉ
bằng lập luận.

**Quyết định**: coi nhóm B là **các công việc kiểm toán riêng**, mỗi vị trí một công việc, đi
**trước** mọi công việc tính năng. Không gộp vào công việc nào khác. Mỗi công việc phải có một
ca kiểm chứng chạy thật, không chỉ đọc mã. Nhóm C **không sinh công việc nào**.

### Đã đo — PostgreSQL 17.12, 2026-12-16

```sql
CREATE TABLE _p (a int, b int, c text, v int);
CREATE UNIQUE INDEX ON _p (a, b, c);
INSERT INTO _p VALUES (1,1,'PUBLIC',1) ON CONFLICT (a,b) DO UPDATE SET v = 2;
```

```text
ERROR:  42P10: there is no unique or exclusion constraint matching
        the ON CONFLICT specification
LOCATION:  infer_arbiter_indexes, plancat.c:948
```

**Khẳng định đúng.** Mệnh đề hai cột không khớp khoá ba cột và **ném lỗi lúc chạy**, không có
cảnh báo nào sớm hơn. Đối chứng: `ON CONFLICT (a,b,c)` đủ ba cột chạy bình thường, và lần chèn
thứ hai đúng là `UPDATE` chứ không sinh dòng mới (`count = 1`, `v = 9`).

Nghĩa là `entitlement.repo.ts:372` sẽ **hỏng mọi lượt mua hàng** ngay khi migration chạy, nếu
không sửa trong cùng thay đổi. Không có bước nào — biên dịch, dựng ảnh, khởi động — bắt được.

---

## R4 — `channel` rỗng sẽ vô hiệu hoá chính khoá duy nhất vừa tạo

**Nhãn: ĐÃ ĐO** — chạy thật trên PostgreSQL 17.12 ngày 2026-12-16

PostgreSQL mặc định coi hai `NULL` trong khoá duy nhất là **khác nhau**. Nếu cột `channel`
cho phép rỗng, hai dòng `(user, product, NULL)` cùng tồn tại được, và ràng buộc mà FR-019 và
FR-020 dựa vào biến mất **mà không câu lệnh nào báo lỗi**.

```sql
CREATE TABLE _probe_b (a int, b int, c text);
CREATE UNIQUE INDEX ON _probe_b (a, b, c);
INSERT INTO _probe_b VALUES (1,1,NULL);   -- INSERT 0 1
INSERT INTO _probe_b VALUES (1,1,NULL);   -- INSERT 0 1  ← LỌT
SELECT count(*) FROM _probe_b WHERE c IS NULL;   -- 2

INSERT INTO _probe_b VALUES (2,2,'PUBLIC');  -- INSERT 0 1
INSERT INTO _probe_b VALUES (2,2,'PUBLIC');  -- ERROR: duplicate key value
```

**Khẳng định đúng, và đối chứng cũng đúng**: cột có giá trị thì khoá chặn, cột rỗng thì khoá
im lặng cho qua. Mất chốt chặn kiểu này không sinh ra lỗi nào để lần theo.

Đây không phải lo xa: repo này đã dính đúng bẫy đó ở đợt tách ví — khoá `("orderId", type,
"userWallet")` với `userWallet` rỗng cho dòng ví sàn đã cho phép hai bút toán hoa hồng của
cùng một đơn sống cạnh nhau. Mất chốt chặn kiểu này là mất im lặng.

**Quyết định**: `channel` là `NOT NULL`, có giá trị mặc định, và migration **lấp đầy toàn bộ
dòng cũ trước khi** tạo khoá mới. Thứ tự trong một migration:

```text
1. ALTER TABLE ... ADD COLUMN channel ... NOT NULL DEFAULT 'PUBLIC'
2. (dữ liệu cũ tự nhận PUBLIC qua DEFAULT — không cần UPDATE riêng)
3. DROP khoá cũ  ("customerId", "productId")
4. CREATE khoá mới ("customerId", "productId", channel)
```

Bước 3 phải đứng **sau** bước 1: giữa hai bước đó khoá cũ vẫn bảo vệ dữ liệu, nên không có
cửa sổ nào bảng mất ràng buộc.

**Phương án đã bỏ**: `NULLS NOT DISTINCT` (PostgreSQL 15+). Chạy được, nhưng là một hành vi
khác thường mà người đọc migration sau này phải biết mới hiểu đúng; cột `NOT NULL` không cần ai
phải biết gì thêm.

---

## R5 — Chỗ móc "tự chấp nhận" nằm ở tầng nào

**Nhãn: ĐÃ ĐO**

`submission.repo.ts:526-530` cho thấy lượt dựng được đẩy sang `READY_FOR_REVIEW` **không phụ
thuộc kết quả quét** — kể cả quét trượt cũng sang chờ duyệt để admin nhìn và từ chối:

```ts
await this.prisma.submission.updateMany({
  where: { id: submissionId, scanAttempt, status: SubmissionStatus.PENDING_SCAN },
  data: { status: SubmissionStatus.READY_FOR_REVIEW },
});
```

Chỗ móc tự nhiên là đây. Nhưng `submission-scan.module.ts` có một ghi chú thiết kế rõ ràng:

> *Deliberately separate from SubmissionModule so the queue slice does not depend on the HTTP
> slice... The module exports the scan service and knows nothing about the queue handler that
> drives it.*

Module quét **cố ý** không biết gì về queue. Nhét lệnh phát thông điệp dựng bản vào
`SubmissionScanService` là phá đúng ranh giới mà ghi chú đó dựng lên.

**Quyết định**: đặt bước tự chấp nhận ở **tầng handler**, nơi đã là bộ chuyển tiếp giao vận
theo đúng ghi chú của chính nó (`consumer/handlers/*.handle.ts`: *"Handlers live in this
module because they are transport adapters"*).

```text
SubmissionScanHandler
  ├─ scanService.run()                 ← module quét, không đổi
  └─ privateBetaPostScan.handle(...)   ← dịch vụ MỚI, chỉ chạy khi type = PRIVATE
       ├─ PASSED            → APPROVED + phát thông điệp dựng bản + thư thành công
       ├─ FAILED_VALIDATION → REJECTED + thư kèm lỗi, không thử lại
       └─ FAILED_COMPILATION→ REJECTED + thư kèm lỗi, không thử lại
```

**Chi tiết quan trọng về khôi phục**: nếu quét đã ghi xong nhưng bước chấp nhận hỏng, handler
trả `RETRY`, Kafka giao lại, và `scanService.run()` lần này trả `ALREADY_DONE` (trạng thái quét
đã chung cuộc). Vì vậy handler **phải gọi bước hậu-quét cả khi kết quả là `ALREADY_DONE`**,
không chỉ khi `COMPLETED`. Bỏ sót điều này thì một lượt dựng riêng tư sẽ nằm vĩnh viễn ở
`READY_FOR_REVIEW` mà không admin nào duyệt — vì luồng riêng tư không có admin.

---

## R6 — Tách ô chờ theo loại là sửa một hàm, không phải một kiến trúc

**Nhãn: ĐÃ ĐO**

`submission.repo.ts:354-363`:

```ts
findOpenSubmission(productId: string): Promise<{ id: string } | null> {
  return this.prisma.submission.findFirst({
    where: { productId, deletedAt: null, status: { in: OPEN_SUBMISSION_STATUSES } },
    select: { id: true },
  });
}
```

Thêm `type` vào mệnh đề `where` và vào chữ ký hàm là đủ cho FR-008. Hàm có đúng **một** nơi gọi
(`submission.service.ts` trong `commitCreate`), nên không có nguy cơ sót nhánh.

Lưu ý một hệ quả: thông điệp lỗi hiện tại là `SubmissionAlreadyOpenException` dùng chung. Sau
khi tách, publisher bị chặn vì một lượt **riêng tư** đang chạy cần đọc ra đúng như vậy, không
phải "bạn đang có một submission chờ duyệt" — nếu không họ sẽ đi tìm ở trang quản lý submission
và không thấy gì.

### Bổ sung 2026-12-16: tách theo `type` thôi là CHƯA ĐỦ

Soi tiếp kịch bản quét hỏng vì hạ tầng:

```text
quét ném ngoại lệ → markTechnicalFailure → scanStatus = ERROR, status GIỮ PENDING_SCAN
                  → handler trả RETRY → 5 lượt trong bộ nhớ → hết → DLQ
```

`recordScanError` **cố ý** giữ lượt dựng ở `PENDING_SCAN` (*"no business result exists, so the
durable scan request stays available for the Admin retry route"*). Nhưng `PENDING_SCAN` nằm
trong `OPEN_SUBMISSION_STATUSES`, nên lượt dựng chết đó **chặn mọi lượt dựng riêng tư tiếp
theo**.

Luồng công khai có lối thoát: route `retryScan`. Nhưng `resolveScanRetryAccess` đòi
`scopes.includes(null)` — **chỉ admin**. Publisher tự mình không thoát được, và kênh riêng tư
không có admin nào theo dõi.

Tài liệu v3 gặp đúng vấn đề này và **chọn sống chung**, ghi thành giới hạn KL-02:
*"A terminal technical failure may leave a submission in `PENDING_SCAN`. Later private builds
can be blocked until manual intervention."*

**Quyết định** (chủ repo chốt 2026-12-16): **không chấp nhận**. Với kênh riêng tư, ô chờ chỉ
tính khi trạng thái quét còn sống:

```text
findOpenSubmission(productId, type = PRIVATE)
    status     = PENDING_SCAN
    scanStatus IN (QUEUED, RUNNING)      ← thêm điều kiện này

findOpenSubmission(productId, type = PUBLIC)
    status IN OPEN_SUBMISSION_STATUSES   ← giữ nguyên từng ký tự
```

Lượt dựng chết nằm lại ở `PENDING_SCAN` / `ERROR` như một bản ghi lịch sử vô hại — không có gói,
không bản phát hành, không ai trỏ vào. Publisher bấm Build lại là có lượt mới.

Lý do không sống chung như v3: một sự cố mạng thoáng qua ba mươi giây không nên khoá publisher
khỏi chức năng dựng bản cho tới khi có người trực. Giá phải trả là **một điều kiện trong một
mệnh đề `where`**.

---

## R7 — Gửi thư từ tiến trình xử lý nền chạy được, nhưng không có móc "hết lượt thử lại"

**Nhãn: ĐÃ ĐO**

Phần chạy được: `ConsumerModule` import `SharedModule`, và `SharedModule` export `EmailService`
(`shared.module.ts:39`). Dịch vụ thư tiêm được vào handler mà không phải nối dây gì thêm.

Phần không có: `kafka.provider.ts:171-204` cho thấy cơ chế thử lại là một vòng lặp **trong bộ
nhớ, trong đúng một lần nhận thông điệp**:

```text
for (attempt = 1; attempt <= maxAttempts; attempt++) {
  ...
  if (result === FAILED) → đẩy hàng đợi lỗi, thoát
  if (attempt < maxAttempts) → chờ rồi thử lại
}
→ đẩy hàng đợi lỗi với lý do 'retry-attempts-exhausted'
```

Không có callback, không có hook, chỉ ghi log rồi đẩy sang hàng đợi lỗi. Vì vậy FR-051 ("chỉ
gửi thư sau khi hết lượt thử lại") **không gắn được vào hạ tầng hàng đợi** mà không sửa hạ tầng
đó — việc mà quyết định #15 đã cấm.

**Quyết định**: handler tự biết nó đang ở lượt thử nào. Dịch vụ hậu-quét nhận thêm thông tin
lượt thử từ ngữ cảnh handler và chỉ gửi thư lỗi hạ tầng khi đang ở lượt cuối. Lỗi workflow thì
gửi ngay, không phụ thuộc lượt thử, vì nó không bao giờ thử lại.

**Chống gửi trùng**: dùng `idempotencyKey` của Resend theo mẫu đã có ở
`email.service.tsx:17 sendReportNotification`. Khoá ghép từ `submissionId` + `scanAttempt` +
loại thư, nên một thông điệp giao lại nhiều lần vẫn chỉ sinh một thư.

### Bổ sung 2026-12-16: "chỉ gửi sau khi hết lượt thử lại" KHÔNG cài được

Mục này ban đầu viết *"handler tự biết nó đang ở lượt thử nào"*. **Đó là giả định sai.** Kiểm
lại `queue.interface.ts:18-25`:

```ts
export type ConsumedMessage<T> = {
  topic: string; partition: number; offset: string;
  key: string | null; message: MessageEnvelope<T>;
  headers: Record<string, string>;
  // KHÔNG có trường attempt
};
```

Và `kafka.provider.ts:171-173` truyền **đúng một đối tượng không đổi** qua mọi lượt:

```ts
for (let attempt = 1; attempt <= input.maxAttempts; attempt += 1) {
  result = await handler(consumedMessage);   // attempt nằm ngoài, handler không thấy
```

`Submission.scanAttempt` cũng không thay thế được: nó chỉ tăng khi admin bấm thử lại, giữ
nguyên suốt cả năm lượt trong bộ nhớ.

**Quyết định** (chủ repo chốt 2026-12-16): **bỏ hẳn loại thư này**. Giữ ba loại còn lại —
workflow sai, đóng gói hỏng, và thành công. Lỗi hạ tầng thì Studio đang theo dõi trạng thái sẽ
thấy `scanStatus = ERROR`. Không sửa hạ tầng hàng đợi, đúng tinh thần quyết định #15.

**Phương án đã bỏ**: thêm `attempt` và `maxAttempts` vào `ConsumedMessage`. Thuần tuý cộng
thêm, không đổi luồng thử lại, handler công khai không đọc nên không ảnh hưởng. Bị loại vì chỉ
phục vụ đúng một loại thư mà Studio vốn đã hiển thị được thông tin đó.

---

## R8 — Thu dọn bản dùng thử cũ: khoá ngoại chặn xoá bản ghi, nhưng xoá tệp thì được

**Nhãn: ĐÃ ĐO**

Khoá ngoại trong `schema.prisma`:

```prisma
ProductRelease  ProductRelease  @relation(fields: [productReleaseId], references: [id],
                                          onDelete: NoAction, onUpdate: NoAction)
```

`onDelete: NoAction` nghĩa là xoá một `ProductRelease` đã từng có `ExecutionLease` trỏ tới sẽ
ném lỗi khoá ngoại. Đó chính là lý do quyết định #8 được đảo lại thành "giữ bản ghi, chỉ xoá
tệp".

Phần xoá tệp đã có sẵn công cụ trong `static.service.ts`:

| Hàm | Dòng | Dùng cho |
|---|---|---|
| `deleteReservedObject(objectKey)` | 275 | Xoá đối tượng trên kho lưu trữ |
| `removeReservedFile(id)` | 269 | Gỡ bản ghi tệp đã đặt chỗ |
| `deleteStatic(id)` | 600 | Xoá bản ghi tệp |

**Quyết định**: thu dọn gồm đúng ba bước, theo thứ tự, và **ghi định danh xuống cơ sở dữ liệu
trước khi xoá bất cứ thứ gì**:

```text
1. ghi lại objectKey + staticId vào bản ghi phát hành cũ (để còn dọn lại nếu hỏng giữa chừng)
2. xoá đối tượng trên kho lưu trữ
3. đặt packageStaticId = NULL, disabledAt = now() trên bản ghi phát hành cũ
4. xoá bản ghi tệp
```

Bước 3 phải đứng trước bước 4: khoá ngoại `ProductRelease.packageStaticId` → `Static` sẽ chặn
xoá tệp nếu bản ghi phát hành còn trỏ vào nó. Hỏng ở bất kỳ bước nào **không** được làm lượt
dựng thất bại (FR-016) — ghi log và để lại cho lần dọn sau.

---

## R9 — Thư viện Launcher hiện tại loại bản dùng thử ra bằng ba điều kiện độc lập

**Nhãn: ĐÃ ĐO**

`launcher.repo.ts` `listForCustomer` có ba mệnh đề, mỗi mệnh đề đủ một mình để bản dùng thử
không bao giờ hiện ra:

| Dòng | Mệnh đề | Vì sao chặn |
|---|---|---|
| 83 | `e."grantSource" = 'ORDER'` | Quyền chia sẻ riêng tư mang nguồn cấp khác |
| 89 | `p.status NOT IN ('SUSPENDED', 'DRAFT')` | Sản phẩm chỉ có bản dùng thử ở trạng thái nháp |
| 66 | `JOIN "ProductRelease" pr ON pr.id = p."currentReleaseId"` | Bản dùng thử nằm ở con trỏ khác |

Ba lớp này là **tin tốt**: chúng có nghĩa là thêm kênh riêng tư không thể vô tình rò rỉ vào
thư viện công khai. FR-047 gần như tự đúng.

**Quyết định**: viết một truy vấn **riêng** cho thư viện bản dùng thử, không chạm một ký tự
nào vào `listForCustomer`. Truy vấn mới phải có hai nhánh hợp nhất:

```text
nhánh 1 — người được cấp quyền: JOIN Entitlement, channel = PRIVATE, còn hiệu lực
nhánh 2 — chủ sở hữu (FR-049b): JOIN PublisherAccount, không cần Entitlement nào
cả hai nhánh: JOIN ProductRelease ON pr.id = p."betaReleaseId"
```

Nhánh 2 là chi phí phát sinh của quyết định "chủ sở hữu tự động chạy được" ở vòng 2.

---

## R10 — Cấp phiên chạy nhận định danh bản phát hành từ phía gọi và không đối chiếu con trỏ

**Nhãn: ĐÃ ĐO**

`execution-authorization.service.ts:774-794` `resourceEligibility` kiểm tra bản phát hành:

```ts
const release = await this.releases.lockForAuthorization(request.releaseId);
if (!release ||
    release.productId !== request.productId ||
    release.status !== ProductReleaseStatus.PUBLISHED ||
    release.disabledAt || !release.publishedAt || !release.packageStaticId ||
    release.packageHash !== request.packageHash)
  throw ProductPackageUnavailableException;
const access = await this.entitlements.lockForAuthorization({
  userId, productId: request.productId, productStatus: product.status,
});
```

Hai điều đáng chú ý:

1. **Quyền được tra theo `productId`, không theo bản phát hành.** Nên nếu không thêm gì, quyền
   dùng thử sẽ mở khoá được bản công khai và ngược lại — đúng điều FR-023 cấm.
2. **Không có điều kiện nào buộc `releaseId` phải là con trỏ hiện hành.** Bản phát hành cũ vẫn
   chạy được miễn là `PUBLISHED` và chưa bị vô hiệu. Nên FR-022 ("chỉ bản dùng thử hiện hành")
   cần một điều kiện mới, không phải sẵn có.

**Quyết định**: thêm đúng một phép đối chiếu sau khi đã có cả `release` và `access`:

```text
nếu release.type = PRIVATE:
    access.channel phải = PRIVATE
    release.id      phải = product.betaReleaseId      ← FR-022
nếu release.type = PUBLIC:
    access.channel phải = PUBLIC                      ← FR-023
```

Bốn tổ hợp phải có ca kiểm riêng, không gộp: quyền công khai × bản công khai (cho qua), quyền
công khai × bản dùng thử (chặn), quyền riêng tư × bản dùng thử hiện hành (cho qua), quyền riêng
tư × bản dùng thử cũ (chặn).

**Lưu ý về thu hồi (FR-043)**: `evaluateUsage` đã trả `REVOKED` cho quyền bị thu hồi và
`lockForAuthorization` đã từ chối khi không `usable`. Nghĩa là FR-043 "chặn cấp phiên mới" chạy
**miễn phí** — không phải viết gì thêm. Phần "không ngắt phiên đang chạy" cũng miễn phí vì
không có cơ chế ngắt nào tồn tại.

---

## R11 — Cửa tải gói hiện bỏ qua MỌI caller có scope, kể cả publisher lạ

**Nhãn: ĐÃ ĐO**

`static.controller.ts:355-357`:

```ts
// Admin (unrestricted, null scope) and Publisher callers are permitted unconditionally.
if (scopes.includes(null) || scopes.some((s) => s !== null)) {
  return;
}
```

Điều kiện thứ hai `scopes.some((s) => s !== null)` đúng với **bất kỳ** scope nào khác `null` —
tức mọi publisher, không riêng publisher sở hữu sản phẩm. Với gói công khai điều này đã là một
cửa rộng sẵn có; với gói bản dùng thử nó sẽ khiến FR-049c ("không xem được bản dùng thử của
publisher khác") **không thành lập**.

**Quyết định**: không sửa nhánh công khai (ngoài phạm vi, và sửa là đổi hành vi đang chạy).
Thêm một nhánh **đứng trước** nhánh đó, chỉ cho gói thuộc bản phát hành riêng tư:

```text
nếu staticId thuộc một ProductRelease có type = PRIVATE:
    cho qua nếu caller là chủ sở hữu sản phẩm đó          (FR-049b)
    cho qua nếu caller giữ quyền channel = PRIVATE còn hiệu lực
                 VÀ release.id = product.betaReleaseId     (FR-022)
    ngược lại từ chối — kể cả admin? → KHÔNG, admin vẫn qua như hiện nay
```

Ghi nhận thẳng: đây là chỗ dễ sai nhất của cả tính năng, vì nó là một nhánh thêm vào một hàm
mà hành vi hiện tại đã rộng. Phải có ca kiểm "publisher B tải gói beta của publisher A" trả về
từ chối.

---

## R12 — Bẫy khi viết test trong repo này

**Nhãn: ĐÃ ĐO** (từ spec 015 R6, cùng cơ chế)

Bất kỳ file test nào chạm tới một model import `system.constant.ts` sẽ kéo theo `config.ts`,
mà `config.ts` gọi `process.exit(1)` khi thiếu `.env`. Trên CI, hệ quả là **chết cả file test**
chứ không phải trượt một ca — và thông báo lỗi không chỉ về nguyên nhân.

**Quyết định**: mọi file test chạm tới model của tính năng này phải
`vi.mock('.../system.constant.ts')` ở đầu file. Test chạm cơ sở dữ liệu thật đặt tên
`*.local.spec.ts` theo quy ước sẵn có để không chạy trên CI.

Thêm một điều từ ghi chép của repo: nghiệm thu hành vi phải chạy trên bản `dist`, không phải
`start:dev`. Trình chạy phát triển không phát sinh siêu dữ liệu decorator nên **DTO không được
xác thực** — một bản dựng riêng tư thiếu trường vẫn qua được ở `start:dev` rồi hỏng trên
production.

---

## R13 — Giao dịch phát hành CÓ chấp nhận sản phẩm ở trạng thái nháp

**Nhãn: ĐÃ ĐO**

Quyết định #4 để sản phẩm chỉ có bản dùng thử nằm vĩnh viễn ở trạng thái nháp. Nếu giao dịch
phát hành đòi trạng thái hoạt động, **mọi lượt dựng riêng tư sẽ chết ở bước cuối** — sau khi đã
quét, đóng gói, mã hoá và tải lên xong. Đây đúng là dạng lỗi của [R1](#r1) và [R2](#r2), nên
phải đọc thân hàm chứ không đoán.

`product-release-build.service.ts:289-295`:

```ts
// Only a DRAFT (first release) or ACTIVE (update) Product with an active, non-deleted
// Publisher may publish; a Product suspended/archived/blocked during build must not publish.
const productEligible =
  (product.productStatus === ProductStatus.DRAFT ||
    product.productStatus === ProductStatus.ACTIVE) &&
  product.publisherStatus === PublisherAccountStatus.ACTIVE &&
  product.publisherDeletedAt === null;
```

**Trạng thái nháp được chấp nhận tường minh**, kèm ghi chú giải thích đúng tình huống "bản phát
hành đầu tiên". Quyết định #4 chạy được, không phải sửa gì.

Hai điều kiện còn lại **vẫn áp dụng** cho luồng riêng tư và là hành vi đúng: publisher bị khoá
hoặc bị xoá thì bản dựng riêng tư cũng không phát hành được. Spec đã xếp tình huống này vào mục
Edge Cases với hướng xử lý "theo đúng chính sách đang áp dụng cho sản phẩm công khai" — điều kiện
sẵn có chính là chính sách đó.

### Hệ quả: đường chấp nhận lời mời KHÔNG dùng lại được `grant()`

`entitlement.service.ts:127-133` ném `EntitlementProductNotActiveException` khi
`product.status !== ACTIVE`:

```ts
// Clarification 2026-11-21: Admin grants only for a Product that is on sale.
if (product.status !== ProductStatus.ACTIVE) { ... throw ... }
```

Sản phẩm chỉ có bản dùng thử nằm ở trạng thái nháp, nên gọi `grant()` sẽ bị từ chối. Đường chấp
nhận lời mời phải **tự ghi bản ghi quyền của nó**, không mượn phương thức cấp quyền của admin.
Ràng buộc "chỉ cấp cho sản phẩm đang bán" là luật của **đường admin**, không phải luật chung.

---

## R14 — Build riêng tư CHIẾM slot draft version của luồng công khai

**Nhãn: ĐÃ ĐO** — phát hiện từ `docs/a2matex-share-project-implementation-v3.md` §3.2, kiểm lại
trên code ngày 2026-12-16

Đây là **lỗ hổng thật trong bản spec đầu**, không phải một chi tiết bổ sung.

`schema.prisma` có:

```prisma
@@unique([projectId, sourceDraftVersion], map: "WorkflowRevision_project_draftVersion_key")
```

Và `workflow-revision.service.ts:93-106` **luôn tạo mới**, không bao giờ tái dùng:

```ts
try {
  return await this.workflowRevisionRepo.create({ projectId, sourceDraftVersion, ... });
} catch (error) {
  if (isUniqueConstraintPrismaError(error)) {
    throw WorkflowRevisionAlreadyExistsException;
  }
  throw error;
}
```

Chuỗi gãy, và nó là **luồng tự nhiên nhất của chính tính năng này**:

```text
1. Build bản dùng thử từ draft v12   → WorkflowRevision(project, 12)  ✓
2. Mời người test, họ chạy, thấy ổn
3. Submit chính draft v12 đó lên chợ → unique violation                ✗
                                        WorkflowRevisionAlreadyExistsException
```

Quyết định #7 và FR-008 của bản spec đầu khẳng định "private và public độc lập, mỗi loại một ô
chờ". Bản đầu chỉ tách `findOpenSubmission` ([R6](#r6)) — **không đủ**. Ô chờ bị chiếm sớm hơn
một bậc, ở tầng `WorkflowRevision`, trước khi chạm tới `Submission`.

Thông báo lỗi còn gây lạc hướng: `submission.service.ts:352-356` ánh xạ vi phạm chứa
`workflowrevisionid` thành `SubmissionAlreadyOpenException` — publisher sẽ đi tìm một submission
đang mở và không thấy gì.

### Phạm vi sửa hẹp hơn tài liệu v3 ngụ ý

v3 §3.2 bước 4 dặn *"Update public read paths using the old unique selector"*. Rà thật:

```bash
grep -rn 'sourceDraftVersion' --include="*.ts" src/ | grep -v 'generated|\.spec\.'
```

21 kết quả, và **không kết quả nào dùng khoá cũ làm bộ chọn tra cứu**. `sourceDraftVersion` chỉ
được: ghi lúc tạo (`workflow-revision.repo.ts:104-118`), chiếu ra như một cột
(`submission.repo.ts:157,197`), hoặc so với `draft.version` để kiểm tươi
(`workflow-revision.service.ts:64`). Không có `where: { projectId_sourceDraftVersion: ... }` ở
bất cứ đâu.

**Khoá này thuần tuý là ràng buộc, không phải đường truy cập.** Nghĩa là đổi nó không làm gãy
truy vấn nào — khác hẳn trường hợp `Entitlement` ở [R3](#r3).

**Quyết định** (chủ repo chốt 2026-12-16): thêm `type` vào `WorkflowRevision`, đổi khoá duy nhất
thành chỉ mục bộ phận chỉ áp cho kênh công khai.

```sql
-- Luật cũ giữ nguyên hiệu lực cho kênh công khai: một draft version một revision.
DROP   INDEX "WorkflowRevision_project_draftVersion_key";
CREATE UNIQUE INDEX "WorkflowRevision_public_draft_key"
ON "WorkflowRevision" ("projectId", "sourceDraftVersion")
WHERE "type" = 'PUBLIC';
```

Sau khi đổi:

| Hành động | Kết quả |
|---|---|
| Build riêng tư draft 12 | Tạo revision `PRIVATE` ✓ |
| Submit công khai draft 12 | Tạo revision `PUBLIC` ✓ |
| Submit công khai draft 12 **lần hai** | Chặn ✓ — luật cũ còn nguyên |
| Build riêng tư draft 12 **lần hai** | Cho phép — không có ràng buộc, và ô chờ submission ở [R6](#r6) mới là chốt chặn |

`type` phải `NOT NULL DEFAULT 'PUBLIC'` vì đúng lý do ở [R4](#r4): giá trị rỗng trong mệnh đề
`WHERE` của chỉ mục bộ phận làm dòng đó rơi ra ngoài chỉ mục, tức mất ràng buộc mà không ai báo.

### Đã đo — PostgreSQL 17.12, 2026-12-16

Dựng lại đúng cấu trúc chỉ mục bộ phận và chạy cả bốn kịch bản:

```sql
CREATE UNIQUE INDEX wr_public ON _wr ("projectId","sourceDraftVersion")
WHERE type = 'PUBLIC';
```

| Kịch bản | Kết quả đo |
|---|---|
| build riêng tư draft 12 | `INSERT 0 1` ✓ |
| submit công khai **cùng** draft 12 | `INSERT 0 1` ✓ ← đây là chỗ hiện đang gãy |
| submit công khai draft 12 **lần hai** | `ERROR: duplicate key value violates "wr_public"` ✓ |
| build riêng tư draft 12 lần hai | `INSERT 0 1` — không ràng buộc, ô chờ submission mới là chốt chặn |

Cả bốn đúng thiết kế. Luật cũ của kênh công khai giữ nguyên hiệu lực.

**Phương án đã bỏ**: tái dùng revision sẵn có cho cả hai kênh. Không giải quyết được —
`Submission.workflowRevisionId` cũng là `@unique`, nên submission thứ hai vẫn gãy; và hai kênh
dùng chung `runtimeIr`/`contentHash` thì kết quả quét của kênh này đè kênh kia.

---

## R15 — Ràng buộc kiểm tra ép `grantedById` phải rỗng cho nguồn cấp mới

**Nhãn: ĐÃ ĐO** — phát hiện từ v3 §3.5, kiểm lại trên file migration

`prisma/migrations/20261121090000_add_entitlement/migration.sql:62-63`:

```sql
CONSTRAINT "Entitlement_granted_by_check"
    CHECK (("grantSource" = 'ADMIN_GRANT') = ("grantedById" IS NOT NULL)),
```

Đây là **tương đương hai chiều**, không phải suy diễn một chiều. Đọc đúng là: `grantedById` có
giá trị **khi và chỉ khi** nguồn cấp là admin.

Hệ quả cho đường chấp nhận lời mời: ghi `grantedById = senderId` — việc rất tự nhiên vì người
gửi *đúng là* người cấp quyền — sẽ **vi phạm ràng buộc và ném lỗi lúc chạy**. Bản spec đầu không
nhắc gì tới ràng buộc này.

**Quyết định**: `grantSource = PRIVATE_SHARE` ghi `grantedById = NULL`. Danh tính người gửi lưu
trong `grantSnapshot` cùng định danh lời mời.

```jsonc
// grantSnapshot khi chấp nhận lời mời
{
  "schemaVersion": 1,
  "invitationId": "<uuid>",
  "senderId": "<uuid>",
  "productId": "<uuid>",
  "acceptedAt": "<thời điểm theo đồng hồ cơ sở dữ liệu>"
}
```

**Không** nới ràng buộc để cho `PRIVATE_SHARE` mang `grantedById`. Ràng buộc này đang bảo vệ một
bất biến thật: chỉ admin mới "cấp" quyền cho người khác. Lời mời là **người nhận tự nhận**, không
phải ai đó cấp cho họ — để rỗng mô tả đúng bản chất hơn.

### Đã đo — PostgreSQL 17.12, 2026-12-16

Dựng lại ràng buộc y nguyên và thử ghi dòng chia sẻ riêng tư có người cấp:

```sql
INSERT INTO _ent (..., "grantSource", "grantedById", channel)
VALUES (5, 5, 'PRIVATE_SHARE', 77, 'PRIVATE');
```

```text
ERROR:  new row for relation "_ent" violates check constraint "ent_granted_by_check"
DETAIL:  Failing row contains (5, 5, 5, PRIVATE_SHARE, 77, PRIVATE).
```

**Khẳng định đúng.** Dòng tương tự với `grantedById = NULL` ghi được bình thường.

---

## R16 — Sập ở đâu thì chạy tiếp ở đâu

**Nhãn: ĐÃ ĐO**

Câu hỏi tất yếu của kiến trúc 2-message: mất một nửa chừng thì làm lại từ đầu hay đi tiếp?

**Có đúng 2 điểm phục hồi, không phải 7.** Khi giao lại, handler vào lại **từ đầu message đó**,
nhưng mỗi bước có chốt chặn đọc trạng thái đã commit nên việc đã xong bị bỏ qua.

### Message 1 — quét, 4 chốt chặn

```ts
// submission-scan.service.ts run()
if (scanAttempt > target.scanAttempt) return INVALID;      // không thể xảy ra
if (scanAttempt < target.scanAttempt) return STALE;        // lượt cũ bị vượt
if (TERMINAL_SUBMISSION_SCAN_STATUSES.includes(...)) return ALREADY_DONE;  // không quét lại
const claimed = await claimScan(...);  if (!claimed) return ALREADY_DONE;
```

`claimScan` (`submission.repo.ts:474-486`) nhận `QUEUED`, `ERROR` **và `RUNNING`**:

> *A redelivered claim is safe to recompute: the scan reads immutable content and writes one
> bounded result.*

Nên **sập giữa lúc đang quét không gây kẹt** — lần giao lại claim lại dòng `RUNNING` và tính
lại. Đây là điều đáng kiểm vì nó là chỗ mắc kẹt điển hình; repo đã xử lý sẵn.

### Message 2 — dựng bản, 4 chốt chặn

```ts
// product-release-build.service.ts build()
if (existing?.status === PUBLISHED) return COMPLETED;   // KHÔNG dựng lại
if (existing?.status === DISABLED)  return INVALID;
const productRelease = existing ?? await createRelease(...);  // không tạo trùng
if (packageStatic.outcome === 'alreadyPublished') return COMPLETED;
```

Nhưng **mọi việc trước lúc phát hành đều làm lại**: đóng gói, mã hoá, đặt chỗ ứng viên, tải lên
kho lưu trữ. Chỉ sau khi giao dịch phát hành commit mới được bỏ qua.

### Bảng tra

| Sập ở đâu | Lần giao lại làm gì |
|---|---|
| Đang quét | Quét lại — đầu vào bất biến, kết quả tất định |
| Quét xong, chưa chấp nhận | Bỏ qua quét, chấp nhận tiếp |
| Chấp nhận rồi, chưa phát thông điệp dựng | Bỏ qua quét và chấp nhận, phát lại thông điệp |
| Đang đóng gói / tải lên | **Đóng gói lại, tải lên lại** |
| Tải lên xong, chưa phát hành | Đóng gói lại, tải lên ứng viên mới |
| Phát hành rồi | Trả `COMPLETED` ngay, không dựng lại |

### Ranh giới giữa hai message kín — với một điều kiện

Bước chấp nhận và bước phát thông điệp dựng nằm trong **cùng một lần chạy handler** của message
quét. Nếu phát thông điệp hỏng, handler trả `RETRY`, Kafka giao lại message quét, `run()` trả
`ALREADY_DONE` — và bước hậu-quét phải chạy lại để phát lại thông điệp dựng.

Đây chính là lý do [R5](#r5) bắt buộc handler **gọi bước hậu-quét kể cả khi kết quả là
`ALREADY_DONE`**. Bỏ sót dòng đó thì lượt dựng riêng tư nằm vĩnh viễn ở `APPROVED` mà không bao
giờ có bản phát hành — và khác luồng công khai, **không có admin nào để bấm duyệt lại**.

### Chỗ thật sự hở: hết lượt thử lại

`KafkaProvider` thử lại trong bộ nhớ, trong một lần nhận thông điệp, hết lượt thì đẩy hàng đợi
lỗi ([R7](#r7)). Sau đó **không có gì tự chạy lại** — bộ khôi phục định kỳ đã bị bỏ ở quyết
định #1.

**Phục hồi: publisher bấm Build lại.** Khả thi vì `APPROVED` không nằm trong
`OPEN_SUBMISSION_STATUSES` nên FR-008 không chặn, và sau [R14](#r14) thì cùng một phiên bản
nháp vẫn dựng lại được. Lượt mới tạo lượt dựng mới và bản phát hành mới. Row `BUILDING` cũ
thành rác nhưng vô hại: không có gói, không `PUBLISHED`, không con trỏ nào trỏ vào.

**Hệ quả cho cách sinh số hiệu phiên bản** — xem [R19](#r19). Đếm số bản phát hành để sinh `N`
là **sai**, vì bản phát hành được tạo trong tiến trình xử lý nền, ngoài mọi khoá.

### So với kiến trúc orchestrator đã bỏ

Orchestrator phục hồi ở mức **từng stage**, nên không phải đóng gói lại khi sập lúc tải lên.
Cái đánh đổi là **CPU và băng thông của một lần đóng gói lại**, không phải tính đúng đắn. Đổi
lại không phải nuôi bảng công việc, cơ chế giành quyền, hàng rào chống worker cũ và cron khôi
phục. Với quy mô hiện tại đây là đánh đổi đúng; nếu sau này gói lớn tới mức đóng gói lại thành
tốn kém thật thì mới cần xem lại.

---

## R17 — Luồng công khai KHÔNG tự đặt con trỏ phát hành, và con trỏ beta có thể bị đẩy lùi

**Nhãn: ĐÃ ĐO**

Phát sinh khi soi lại kịch bản hai lượt dựng chạy song song.

### Luồng công khai tách "phát hành" khỏi "chọn bản hiện hành"

Rà mọi chỗ ghi `Product.currentReleaseId`: chỉ có `product-release.service.ts:229, 296, 298`,
tất cả đều thuộc **đường quản lý thủ công** (`product-release-management.controller.ts`).

Giao dịch phát hành trong `product-release-build.service.ts:261-375` chỉ gọi `markPublished` —
đặt release thành `PUBLISHED` — và **không chạm `Product.currentReleaseId`**. Một hành động
riêng của con người mới đẩy bản đó thành hiện hành.

Spec này (FR-013, FR-014) cho giao dịch phát hành **tự động** đặt `betaReleaseId`. Với kênh
riêng tư thì tự động là đúng: publisher bấm Build là có bản dùng thử, không phải bấm thêm lần
nữa. Nhưng phải ghi rõ đây là **hành vi mới**, không phải sao chép luồng công khai. Bản plan
đầu mô tả nó như đang mirror — không đúng.

Chỗ đặt vẫn tự nhiên: giao dịch phát hành **đã** khoá `Product` qua `lockProductForPublication`,
nên thêm một lệnh ghi con trỏ ở đó không đổi thứ tự khoá.

### Hệ quả: con trỏ beta có thể bị đẩy lùi

`APPROVED` **không** nằm trong `OPEN_SUBMISSION_STATUSES` (chỉ `PENDING_SCAN` và
`READY_FOR_REVIEW`). Nên trong lúc thông điệp dựng đang chạy, publisher bấm Build lần nữa là
có hai lượt cùng sống. Lượt cũ về đích muộn sẽ ghi đè con trỏ của lượt mới.

FR-018 viết "không đưa con trỏ lùi về bản cũ hơn" — **hiện chưa có gì bảo đảm điều đó.**

Repo có sẵn đúng công cụ cho chốt chặn này:

```ts
// product-release.repo.ts:176-186 — ĐỊNH NGHĨA RỒI NHƯNG KHÔNG AI GỌI
// "read the current release's Submission number while the Product lock keeps
//  `currentReleaseId` stable"
async getCurrentReleaseNumber(currentReleaseId: string): Promise<number | null>
```

Và `lockBuildingForPublication` đã chiếu sẵn `s.number AS "submissionNumber"` kèm ghi chú *"so
the caller has the new release's number for the stale-release guard"*. Cả hai mảnh đã có; chốt
chặn chưa bao giờ được nối.

**Quyết định**: nối nó, cho kênh riêng tư. Trong giao dịch phát hành, dưới khoá `Product`:

```text
nếu product.betaReleaseId là NULL     → đặt con trỏ
ngược lại:
    đọc submissionNumber của betaReleaseId hiện tại
    nếu submissionNumber của ứng viên  >  số hiện tại → đặt con trỏ
    ngược lại → phát hành release nhưng KHÔNG đổi con trỏ, trả về 'superseded'
```

Release vẫn được đánh dấu `PUBLISHED` — nó là một bản dựng hợp lệ, chỉ không còn là bản mới
nhất. Không xoá, không coi là lỗi.

**Kiến trúc orchestrator không giải quyết việc này miễn phí.** Tài liệu v3 thừa nhận thẳng ở
KL-01: *"Different builds may finish out of order. A later completion can replace a newer
result... Do not add build sequence comparison."* Nó **chọn sống chung với vấn đề**. Chốt chặn
cần viết là như nhau ở cả hai kiến trúc.

### Ghi chú cho kênh công khai

**Không** nối chốt chặn này vào nhánh công khai. Luồng công khai không tự đặt con trỏ nên nó
không có vấn đề này, và thêm điều kiện vào đó là đổi hành vi đang chạy.

---

## R18 — Bất biến dễ vỡ nhất của kiến trúc 2-message

**Nhãn: ĐÃ ĐO** — đánh giá rủi ro, không phải phát hiện lỗi

[R16](#r16) chỉ ra handler **phải** gọi bước hậu-quét kể cả khi `run()` trả `ALREADY_DONE`.
Đáng ghi riêng vì đây là **điểm yếu cấu trúc** của lựa chọn kiến trúc ở quyết định #1.

Vấn đề: bất biến này sống trong **một câu điều kiện**, không trong một cấu trúc dữ liệu.
`ALREADY_DONE` đọc tự nhiên là "xong rồi, không cần làm gì". Người sau dọn dẹp handler rất dễ
bỏ nhánh đó đi, và hậu quả là lượt dựng riêng tư nằm vĩnh viễn ở `APPROVED` không bao giờ có
bản phát hành — **lặng lẽ**, vì không có admin nào chờ duyệt để phát hiện.

Kiến trúc orchestrator biến nó thành cấu trúc: máy trạng thái có stage, nên "đã quét xong
nhưng chưa chấp nhận" là một trạng thái rõ ràng chứ không phải một nhánh dễ bỏ sót. Đây là ưu
thế thật về độ bền trước thời gian của hướng đã bị loại.

**Cách trả giá đã chọn**, rẻ hơn nhiều so với dựng orchestrator:

1. Một ca kiểm thử **bắt buộc**: mô phỏng giao lại thông điệp quét sau khi trạng thái quét đã
   chung cuộc, khẳng định bước hậu-quét vẫn chạy và vẫn phát lại thông điệp dựng.
2. Bình luận tại chỗ ở nhánh đó, nói rõ vì sao nó tồn tại và điều gì hỏng nếu bỏ.
3. Ghi vào `tasks.md` như một yêu cầu riêng, không gộp vào công việc nào khác.

---

## R19 — Số hiệu `beta.N` phải sinh từ số thứ tự lượt dựng, không phải từ số bản phát hành

**Nhãn: ĐÃ ĐO**

[R17](#r17) vừa thừa nhận hai lượt dựng riêng tư có thể cùng sống (FR-018a). Điều đó làm hỏng
cách sinh số hiệu mà [R1](#r1) và contracts §2.1 bỏ ngỏ nguồn.

### Đếm bản phát hành thì va chạm

`createRelease` chạy trong tiến trình xử lý nền, **ngoài mọi khoá**
(`product-release-build.service.ts:199`). Kịch bản:

```text
lượt 1: submission commit → APPROVED → phát thông điệp dựng
lượt 2: submission commit (được phép — APPROVED không chiếm ô chờ)
cả hai consumer đọc số bản phát hành riêng tư: đều thấy 2
cả hai tính ra 0.0.1-beta.3
lượt về sau → unique([productId, version]) từ chối
```

Lượt thua **đã quét xong và đã đóng gói xong** mới gãy ở `createRelease`. Toàn bộ công sức đó
mất trắng, và thông báo lỗi là một vi phạm khoá duy nhất chứ không nói gì về nguyên nhân thật.

Chính `createRelease` cũng đã cảnh báo điều này trong ghi chú của nó:

> *Only join the same Submission. A different Submission claiming the same Product/version is
> still a real conflict, not permission to reuse its row.*

### `Submission.number` không có vấn đề đó

`submission.service.ts` cấp số thứ tự **bên trong** giao dịch tạo lượt dựng, sau khi đã khoá
sản phẩm:

```text
dòng 271  @Transactional({ ... })
dòng 290  const product = await this.submissionRepo.lockOwnedProduct({ ... })
dòng 325  number: await this.submissionRepo.getNextSubmissionNumber(product.id)
```

Khoá sản phẩm nối tiếp hoá việc cấp số, và `@@unique([productId, number])` là chốt chặn cuối.
Hai lượt dựng song song **không thể** nhận cùng một số.

**Quyết định**: sinh `N` từ `Submission.number`.

```text
0.0.1-beta.<Submission.number>
```

`getNextSubmissionNumber` đếm **mọi loại** lượt dựng của sản phẩm (đã kiểm: mệnh đề `where` chỉ
có `productId`), nên số hiệu bản dùng thử sẽ có **khoảng trống** khi xen giữa là lượt dựng công
khai hoặc lượt quét chết. Khoảng trống là chấp nhận được — FR-007 chỉ đòi tăng dần và không
trùng, không đòi liên tục.

Tài liệu v3 §5.5 đã cảnh báo đúng điều này và tôi đọc mà không mang sang:

> *A proposed version strategy is `1.0.<submissionNumber>`. Gaps are acceptable. **Do not
> calculate the next version from rows that cleanup can delete.***

Lợi thế phụ: `Submission.number` **cũng** là khoá so sánh của chốt chặn chống lùi con trỏ
(FR-018b, [R17](#r17)). Một nguồn sự thật cho cả hai quy tắc, không phải hai.

---

## R20 — Giá trị enum thêm mới KHÔNG dùng được trong cùng transaction

**Nhãn: ĐÃ ĐO** — phát hiện **trong lúc đo**, không có trong bất kỳ bản thiết kế nào trước đó

Khi diễn tập migration `Entitlement`, lệnh thêm giá trị enum và lệnh dùng nó buộc phải tách ra
hai lần gọi mới chạy được. Đo cho rõ ranh giới:

```sql
BEGIN;
ALTER TYPE e2 ADD VALUE 'B';
INSERT INTO _tx VALUES ('B');
COMMIT;
```

```text
ERROR:  unsafe use of new value "B" of enum type e2
HINT:   New enum values must be committed before they can be used.
ROLLBACK
```

Đo tiếp để tìm đúng ranh giới — và ranh giới này quyết định cấu trúc file migration:

| Thao tác | Trong cùng transaction? |
|---|---|
| `CREATE TYPE` enum **mới** rồi dùng ngay (cột, `DEFAULT`, `INSERT`, chỉ mục bộ phận) | ✅ **Được** |
| `ALTER TYPE ... ADD VALUE` rồi **dùng giá trị đó** | ❌ **Không** |
| `ALTER TYPE ... ADD VALUE` đứng một mình | ✅ Được |
| Dùng giá trị đó ở transaction **sau** | ✅ Được |

**Hệ quả cho tính năng này**: `ReleaseChannel` và `InvitationStatus` là enum **mới**, nên toàn
bộ việc tạo cột, đặt `DEFAULT 'PUBLIC'`, lấp dữ liệu cũ và tạo chỉ mục bộ phận nằm gọn trong
một migration — đã đo, chạy được.

Riêng `PRIVATE_SHARE` là **thêm vào enum đang có** (`EntitlementGrantSource`). Migration hiện
tại không dùng tới literal đó (không có lệnh lấp dữ liệu nào cần, không ràng buộc kiểm tra nào
tham chiếu), nên về lý thuyết vẫn chạy. Nhưng đó là **sự an toàn tình cờ**: ai đó thêm một lệnh
lấp dữ liệu hay một ràng buộc kiểm tra tham chiếu `'PRIVATE_SHARE'` sau này là migration gãy,
và thông báo lỗi không chỉ về nguyên nhân thật.

**Quyết định**: tách thành **hai file migration**.

```text
migration A   ALTER TYPE "EntitlementGrantSource" ADD VALUE 'PRIVATE_SHARE';
              (chỉ một lệnh, không dùng giá trị mới)

migration B   mọi thứ còn lại — enum mới, 5 bảng, 2 khoá duy nhất,
              bảng Invitation, các chỉ mục bộ phận
```

Hai khoá duy nhất vẫn nằm **cùng** trong migration B theo đúng yêu cầu ở
[data-model.md](./data-model.md) mục 5 — việc tách chỉ đẩy một lệnh enum ra trước, không chia
nhỏ phần đổi khoá.

Tài liệu v3 §3.5 có nhắc đúng hướng này (*"Apply enum additions in a separate committed
migration when required by the database"*) nhưng để ở dạng điều kiện, không nói rõ điều kiện đó
là gì. Nay đã đo: điều kiện là **có dùng giá trị mới trong cùng migration hay không**.

---

## Tổng kết phép đo

Chạy ngày **2026-12-16** trên **PostgreSQL 17.12** (container nháp `postgres:17-alpine`, không
volume, không cổng, tự xoá — không chạm dữ liệu dự án). Khớp phiên bản production.

| Mục | Khẳng định | Kết quả |
|---|---|---|
| R3 | `ON CONFLICT` hai cột thất bại khi khoá có ba cột | ✅ `ERROR 42P10` |
| R4 | Giá trị rỗng làm khoá duy nhất mất tác dụng | ✅ hai dòng `NULL` cùng lọt, dòng có giá trị bị chặn |
| R14 | Chỉ mục bộ phận cho kênh công khai | ✅ cả bốn kịch bản đúng |
| R15 | Ràng buộc kiểm tra ép người cấp phải rỗng | ✅ chặn đúng |
| — | Diễn tập đủ thứ tự migration `Entitlement` | ✅ lấp dữ liệu cũ đúng, hai kênh cùng tồn tại, trùng hoàn toàn bị chặn |
| R20 | Giá trị enum mới dùng được trong cùng transaction? | ❌ **không** — phát hiện mới |

**Cổng chặn đã gỡ.** Không còn mục nào mang nhãn CHƯA ĐO.

### Vẫn phải đo khi implement

| Mục | Đo gì | Ở đâu |
|---|---|---|
| — | Migration thật chạy sạch trên cơ sở dữ liệu rỗng | [quickstart.md](./quickstart.md) Bước 3 |
| R8 | Khoá ngoại chặn xoá bản phát hành đã có phiên chạy | [quickstart.md](./quickstart.md) Bước 7a |

Hai mục này cần schema thật của dự án, không dựng lại bằng bảng nháp được.
