# Data Model: Chia sẻ bản dùng thử riêng tư

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Ngày**: 2026-12-15

Bốn bảng sửa, một bảng thêm, hai enum thêm, một enum mở rộng. Toàn bộ nằm trong **một**
migration, vì bước đổi khoá duy nhất của `Entitlement` không được để hở cửa sổ nào.

---

## 1. Enum

### 1.1 `ReleaseChannel` — mới

```prisma
enum ReleaseChannel {
  PUBLIC
  PRIVATE
}
```

Dùng cho `Submission.type`, `ProductRelease.type` và `Entitlement.channel`. Một enum chung chứ
không phải ba enum riêng: cả ba luôn mang cùng tập giá trị và luôn được so sánh với nhau
(R10 — đối chiếu `release.type` với `access.channel`). Ba enum riêng sẽ buộc phải viết hàm
chuyển đổi giữa chúng mà không thêm được gì.

### 1.2 `InvitationStatus` — mới

```prisma
enum InvitationStatus {
  PENDING
  ACCEPTED
  CANCELLED
}
```

Không có `EXPIRED` vì quyết định #14 bỏ hạn riêng cho lời mời, nên không có gì sinh ra trạng
thái đó. Không có `DECLINED` vì spec không có màn hình từ chối (Out of Scope).

### 1.3 `EntitlementGrantSource` — mở rộng

```prisma
enum EntitlementGrantSource {
  ORDER
  ADMIN_GRANT
  PRIVATE_SHARE   // thêm
}
```

Thêm giá trị vào enum PostgreSQL là thao tác không khoá bảng và không ảnh hưởng dòng cũ.

---

## 2. `Submission` — thêm `type`

```prisma
type  ReleaseChannel  @default(PUBLIC)
```

| | |
|---|---|
| Mặc định | `PUBLIC` — mọi dòng hiện có tự nhận giá trị đúng, không cần câu `UPDATE` riêng |
| Chỉ mục | Thêm `type` vào `@@index([status, createdAt])`? **Không.** Xem ghi chú dưới |

**Ghi chú về chỉ mục**: hàm duy nhất lọc theo `type` là `findOpenSubmission` (R6), và nó lọc
theo `productId` trước — `@@unique([productId, number])` đã phục vụ đường truy cập đó. Thêm chỉ
mục cho một truy vấn đã có chỉ mục là chi phí ghi vô ích (Nguyên tắc VI).

**Ràng buộc nghiệp vụ không biểu diễn được bằng schema**: mỗi `(productId, type)` chỉ có tối đa
một lượt **đang mở**, và "đang mở" khác nhau giữa hai kênh ([R6](./research.md)):

| Kênh | Điều kiện "đang mở" |
|---|---|
| `PUBLIC` | `status IN OPEN_SUBMISSION_STATUSES` — **giữ nguyên từng ký tự** |
| `PRIVATE` | `status = PENDING_SCAN` **và** `scanStatus IN (QUEUED, RUNNING)` |

Kênh riêng tư hẹp hơn vì `recordScanError` cố ý giữ lượt dựng ở `PENDING_SCAN` để chừa đường
cho route thử lại — mà route đó chỉ admin gọi được, và kênh riêng tư không có admin theo dõi.
Không thu hẹp thì một sự cố mạng thoáng qua khoá publisher khỏi chức năng dựng bản (FR-008c).

Không dùng chỉ mục bộ phận cho ràng buộc này: tập trạng thái sẽ lệch khi ai đó thêm trạng thái
mới. Giữ ở tầng ứng dụng, trong cùng giao dịch đã khoá `Product`.

**`number` là nguồn sự thật cho hai quy tắc khác** ([R19](./research.md)): số hiệu phiên bản
bản dùng thử (`0.0.1-beta.<number>`) và phép so sánh chống lùi con trỏ (FR-018b). Nó được cấp
trong cùng giao dịch, dưới khoá `Product`, nên hai lượt dựng song song không nhận cùng một số —
khác hẳn số bản phát hành, vốn được cấp ở tiến trình nền ngoài mọi khoá.

---

## 2b. `WorkflowRevision` — thêm `type` và đổi khoá duy nhất thành chỉ mục bộ phận

Xem [R14](./research.md). Đây là thay đổi **thêm vào sau** khi đối chiếu với tài liệu v3, vì bản
thiết kế đầu bỏ sót ràng buộc này.

```prisma
type  ReleaseChannel  @default(PUBLIC)   // NOT NULL — cùng lý do với R4

// BỎ: @@unique([projectId, sourceDraftVersion], map: "WorkflowRevision_project_draftVersion_key")
// THAY bằng chỉ mục bộ phận viết tay trong migration:
```

```sql
DROP   INDEX "WorkflowRevision_project_draftVersion_key";
CREATE UNIQUE INDEX "WorkflowRevision_public_draft_key"
ON "WorkflowRevision" ("projectId", "sourceDraftVersion")
WHERE "type" = 'PUBLIC';
```

### Vì sao an toàn hơn trường hợp `Entitlement`

Rà toàn bộ 21 vị trí dùng `sourceDraftVersion`: **không vị trí nào dùng khoá cũ làm bộ chọn tra
cứu**. Cột này chỉ được ghi lúc tạo, chiếu ra như một cột thường, hoặc so với `draft.version` để
kiểm tươi. Khoá này thuần tuý là **ràng buộc**, không phải **đường truy cập** — nên đổi nó không
làm gãy truy vấn nào.

Khác hẳn `Entitlement` ở mục 5, nơi khoá cũ vừa là ràng buộc vừa là bộ chọn của bảy câu lệnh.

### Hành vi sau khi đổi

| Hành động | Trước | Sau |
|---|---|---|
| Build riêng tư draft 12 | ✓ | ✓ (revision `PRIVATE`) |
| Submit công khai draft 12 **sau đó** | ✗ vi phạm khoá | ✓ (revision `PUBLIC`) |
| Submit công khai draft 12 lần hai | ✗ | ✗ — luật cũ còn nguyên |
| Build riêng tư draft 12 lần hai | ✓ | ✓ — ô chờ submission mới là chốt chặn |

`type` phải `NOT NULL DEFAULT 'PUBLIC'`: giá trị rỗng làm dòng đó rơi ra ngoài mệnh đề `WHERE`
của chỉ mục bộ phận, tức mất ràng buộc mà không câu lệnh nào báo — cùng cơ chế với [R4](./research.md).

**Bất biến ở tầng ứng dụng**: `WorkflowRevision.type` luôn bằng `Submission.type` của lượt dựng
dùng nó. Giữ ở một chỗ duy nhất bằng cách truyền kênh xuống `createFromDraft`, không nhận từ
tham số rời.

---

## 3. `ProductRelease` — thêm `type`

```prisma
type  ReleaseChannel  @default(PUBLIC)
```

| | |
|---|---|
| Mặc định | `PUBLIC` |
| Bất biến | `ProductRelease.type` MUST luôn bằng `Submission.type` của lượt dựng sinh ra nó |

Bất biến trên không có khoá ngoại nào bảo vệ. Nó được giữ ở một chỗ duy nhất: hàm tạo bản phát
hành chép `type` từ lượt dựng, không bao giờ nhận `type` từ tham số. Đây là lựa chọn có chủ
đích — một tham số là một chỗ để truyền sai.

**Không đổi** `@@unique([productId, version])`. R1 đã xử lý xung đột không gian tên bằng hậu
tố, nên ràng buộc đang chạy giữ nguyên từng ký tự.

---

## 4. `Product` — thêm `betaReleaseId`

```prisma
betaReleaseId  String?          @db.Uuid
betaRelease    ProductRelease?  @relation("BetaProductRelease", fields: [betaReleaseId], references: [id])
```

Song song hoàn toàn với `currentReleaseId` đang có. Hai con trỏ độc lập; không có ràng buộc nào
buộc chúng khác nhau, vì về mặt dữ liệu chúng *luôn* khác nhau (một bản phát hành chỉ có một
`type`).

**Bất biến ở tầng ứng dụng**: bản phát hành mà `betaReleaseId` trỏ tới phải thuộc cùng sản phẩm
và có `type = PRIVATE`. Kiểm tra trong giao dịch phát hành, dưới khoá `Product` (thứ tự khoá
`Product → ProductRelease` đã có sẵn, không đổi).

---

## 5. `Entitlement` — thêm `channel` và đổi khoá duy nhất

**Đây là thay đổi nguy hiểm nhất của cả tính năng.** Xem [R3](./research.md) và [R4](./research.md).

```prisma
channel  ReleaseChannel  @default(PUBLIC)   // NOT NULL — xem R4

@@unique([customerId, productId, channel])  // thay cho @@unique([customerId, productId])
```

### Hai file migration, không phải một

Xem [R20](./research.md) — đo được: giá trị thêm vào một enum **đang có** không dùng được trong
cùng transaction (`ERROR: unsafe use of new value`). Enum **mới tạo** thì dùng ngay được.

```text
migration A   ALTER TYPE "EntitlementGrantSource" ADD VALUE 'PRIVATE_SHARE';
              chỉ một lệnh, không dùng tới giá trị mới

migration B   mọi thứ còn lại — enum mới, 5 bảng, 2 khoá duy nhất,
              bảng Invitation, các chỉ mục bộ phận
```

Tách ra không phải vì migration hiện tại gãy — nó không dùng literal `'PRIVATE_SHARE'` nên vẫn
chạy. Tách vì đó là **an toàn tình cờ**: ai đó thêm một lệnh lấp dữ liệu hay ràng buộc kiểm tra
tham chiếu giá trị đó là gãy, với thông báo lỗi không chỉ về nguyên nhân.

### Thứ tự bắt buộc bên trong migration B

```text
1. ALTER TABLE "Entitlement"
     ADD COLUMN channel "ReleaseChannel" NOT NULL DEFAULT 'PUBLIC';
2. DROP khoá cũ  ("customerId", "productId")
3. CREATE khoá mới ("customerId", "productId", channel)
```

**Đã diễn tập đủ ba bước trên PostgreSQL 17.12** với bảng có sẵn hai dòng dữ liệu
([research.md](./research.md) mục Tổng kết phép đo): dòng cũ nhận `PUBLIC` đúng, hai kênh cùng
tồn tại trên một cặp người dùng/sản phẩm, và dòng trùng hoàn toàn bị chặn.

Bước 1 **phải** đứng trước bước 2. Giữa hai bước, khoá cũ vẫn còn, nên không có khoảnh khắc nào
bảng mất ràng buộc chống trùng. Nếu đảo thứ tự, cửa sổ đó cho phép hai dòng trùng lọt vào và
bước 3 sẽ thất bại — trên cơ sở dữ liệu production, giữa lúc deploy.

`DEFAULT 'PUBLIC'` lấp đầy dòng cũ ngay trong `ADD COLUMN`, nên không cần câu `UPDATE` riêng và
không có cửa sổ nào cột mang giá trị rỗng.

### Hệ quả bắt buộc xử lý

| Vị trí | Việc phải làm |
|---|---|
| `entitlement.repo.ts:372` | `ON CONFLICT ("customerId","productId")` → thêm `channel`. **Gãy lúc chạy, không gãy lúc biên dịch** |
| `entitlement.repo.ts:278` | Khoá ghép Prisma đổi tên → gãy lúc biên dịch, TypeScript tự bắt |
| `entitlement.repo.ts:157,170,224,250,337` | SQL thô → thêm điều kiện `channel` |
| `launcher.repo.ts:64` | SQL thô → thêm `AND e.channel = 'PUBLIC'` |

### Quan hệ với `grantSource`

`channel` và `grantSource` **không** thay thế nhau:

| `grantSource` | `channel` hợp lệ | Nghĩa |
|---|---|---|
| `ORDER` | `PUBLIC` | Mua trên chợ |
| `ADMIN_GRANT` | `PUBLIC` | Admin cấp bù |
| `PRIVATE_SHARE` | `PRIVATE` | Chấp nhận lời mời dùng thử |

Quan hệ này không được biểu diễn bằng ràng buộc kiểm tra: thêm một `CHECK` ở đây sẽ phải sửa
mỗi lần có nguồn cấp mới, và lỗi vi phạm sẽ hiện ra dưới dạng lỗi cơ sở dữ liệu thô ở đường mua
hàng. Giữ ở tầng ứng dụng, nơi lỗi có thông báo đọc được.

### Ràng buộc kiểm tra SẴN CÓ ép `grantedById` phải rỗng

Xem [R15](./research.md). `prisma/migrations/20261121090000_add_entitlement/migration.sql:62`:

```sql
CONSTRAINT "Entitlement_granted_by_check"
    CHECK (("grantSource" = 'ADMIN_GRANT') = ("grantedById" IS NOT NULL)),
```

**Tương đương hai chiều.** Dòng `PRIVATE_SHARE` mang `grantedById` sẽ vi phạm và ném lỗi lúc
chạy. Đường chấp nhận lời mời ghi:

| Trường | Giá trị |
|---|---|
| `grantSource` | `PRIVATE_SHARE` |
| `grantedById` | **`NULL`** — ràng buộc ép |
| `grantSnapshot` | `{ schemaVersion, invitationId, senderId, productId, acceptedAt }` |
| `latestOrderId`, `latestProductOfferId`, `oneTimePurchasedAt` | `NULL` |
| Các trường thu hồi | `NULL` lúc tạo |

**Không nới ràng buộc.** Nó đang giữ một bất biến thật: chỉ admin mới "cấp" quyền cho người
khác. Lời mời là người nhận **tự nhận**, không phải ai đó cấp cho họ — để rỗng mô tả đúng hơn.

---

## 6. `Invitation` — bảng mới

```prisma
model Invitation {
  id          String            @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  senderId    String            @db.Uuid
  receiverId  String            @db.Uuid
  productId   String            @db.Uuid
  status      InvitationStatus  @default(PENDING)
  startsAt    DateTime          @db.Timestamptz(6)
  expiresAt   DateTime          @db.Timestamptz(6)
  acceptedAt  DateTime?         @db.Timestamptz(6)
  cancelledAt DateTime?         @db.Timestamptz(6)
  createdAt   DateTime          @default(now()) @db.Timestamptz(6)
  updatedAt   DateTime?         @db.Timestamptz(6)

  sender    User     @relation("InvitationSender",   fields: [senderId],   references: [id], onDelete: NoAction, onUpdate: NoAction)
  receiver  User     @relation("InvitationReceiver", fields: [receiverId], references: [id], onDelete: NoAction, onUpdate: NoAction)
  Product   Product  @relation(fields: [productId], references: [id], onDelete: NoAction, onUpdate: NoAction)

  @@index([receiverId, status])
  @@index([productId, status])
}
```

### Chỉ mục duy nhất bộ phận — SQL thủ công

Prisma không diễn đạt được chỉ mục bộ phận có mệnh đề `WHERE`, nên câu này viết tay trong
migration (FR-032):

```sql
CREATE UNIQUE INDEX "Invitation_pending_receiver_product_key"
ON "Invitation" ("receiverId", "productId")
WHERE status = 'PENDING';
```

Chỉ mục này là **chốt chặn thật**, không phải tối ưu. Nó biến "gửi trùng" từ một cuộc đua ở
tầng ứng dụng thành một lỗi khoá duy nhất mà tầng ứng dụng bắt và dịch thành "trả lại lời mời
đang treo" (FR-033).

`receiverId` và `productId` đều `NOT NULL`, nên bẫy NULL ở [R4](./research.md) không áp dụng ở
đây.

### Vì sao `expiresAt` là `NOT NULL`

Khác với `Entitlement.expiresAt` (nullable, nghĩa là vĩnh viễn), lời mời dùng thử **luôn** có
hạn: quyết định #10 bắt publisher nhập cả hai mốc. Để nullable là mở cửa cho một lời mời tạo ra
quyền vĩnh viễn, thứ không có trong spec.

### Ràng buộc kiểm tra

```sql
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_period_check"
  CHECK ("expiresAt" > "startsAt");
```

Ràng buộc này đáng có ở tầng dữ liệu (khác với quan hệ `grantSource`/`channel` ở mục 5) vì nó
không bao giờ phải đổi khi nghiệp vụ mở rộng, và vi phạm nó là lỗi lập trình chứ không phải lỗi
người dùng — người dùng đã bị Zod chặn trước (FR-031).

### Không có khoá ngoại tới `Entitlement`

Lời mời **không** trỏ tới quyền nó tạo ra. Tra ngược được qua `(receiverId, productId,
channel = PRIVATE)`. Thêm một cột khoá ngoại ở đây tạo ra hai nguồn sự thật phải giữ đồng bộ mà
không mở ra truy vấn nào mới (Nguyên tắc VI).

---

## 7. Bảng tổng hợp thay đổi

| Bảng | Thêm | Sửa | Rủi ro |
|---|---|---|---|
| `Submission` | `type` | — | Thấp — chỉ thêm cột có mặc định |
| `WorkflowRevision` | `type` | **khoá duy nhất → chỉ mục bộ phận** | Thấp — khoá cũ không phải đường truy cập ([R14](./research.md)) |
| `ProductRelease` | `type` | — | Thấp |
| `Product` | `betaReleaseId` + quan hệ | — | Thấp |
| `Entitlement` | `channel` | **khoá duy nhất** | **Cao** — xem [R3](./research.md), [R4](./research.md) |
| `Invitation` | cả bảng | — | Thấp — bảng mới, không ai đọc |
| `EntitlementGrantSource` | `PRIVATE_SHARE` | — | Thấp |

**Không bảng nào bị xoá cột, đổi kiểu, hay đổi tên.** Mọi thay đổi đều cộng thêm, trừ **hai**
khoá duy nhất bị thay.

Hai khoá đó **không cùng mức rủi ro**, và lý do đáng ghi rõ:

| | `WorkflowRevision` | `Entitlement` |
|---|---|---|
| Khoá cũ dùng làm bộ chọn tra cứu? | **Không** — 0 vị trí | **Có** — 7 câu lệnh |
| Gãy nếu quên sửa | Không gãy gì | Đường mua hàng, **lúc chạy** |
| Công việc kiểm toán kèm theo | Không | Mỗi vị trí một công việc riêng |

Cả hai nằm trong **cùng một migration**: giữa lúc đổi hai khoá không được có trạng thái nào mà
một trong hai bảng mất ràng buộc.

---

## 8. Chuyển trạng thái

### `Submission` khi `type = PRIVATE`

```text
PENDING_SCAN ─ quét PASSED ──────────────→ APPROVED   (tự động, R5)
             ├ quét FAILED_VALIDATION ──→ REJECTED   (tự động, không thử lại)
             ├ quét FAILED_COMPILATION ─→ REJECTED   (tự động, không thử lại)
             └ quét ERROR ──────────────→ PENDING_SCAN (giữ nguyên, thử lại)
```

`READY_FOR_REVIEW` **không bao giờ** là trạng thái nghỉ của một lượt riêng tư. Nó có thể xuất
hiện trong khoảnh khắc giữa lúc kết quả quét được ghi và lúc bước tự chấp nhận chạy; handler
phải xử lý được việc gặp lại trạng thái đó khi thông điệp bị giao lại (R5).

`CHANGES_REQUESTED` không bao giờ xuất hiện — không có admin để yêu cầu sửa.

### `Invitation`

```text
PENDING ─ người nhận chấp nhận ─→ ACCEPTED   (+ tạo Entitlement, cùng giao dịch)
        └ publisher huỷ ────────→ CANCELLED

ACCEPTED ─ publisher thu hồi ──→ (trạng thái lời mời KHÔNG đổi)
                                  Entitlement.status = REVOKED
```

Thu hồi tác động lên **quyền**, không lên lời mời. Lời mời là bản ghi lịch sử của một hành động
đã xảy ra; viết lại nó là xoá dấu vết. Muốn biết quyền còn sống không thì đọc `Entitlement`.

### `Product.betaReleaseId`

```text
NULL ─ bản dùng thử đầu phát hành ──→ release A
release A ─ bản kế phát hành ───────→ release B   (A: disabledAt = now, packageStaticId = NULL)
```

Con trỏ **không bao giờ** quay lại bản cũ hơn. Có **hai** tình huống khác nhau, đừng gộp:

**1. Cùng một lượt dựng, thông điệp bị giao lại** (FR-018). Bản phát hành của nó đã `PUBLISHED`
nên `build()` trả `COMPLETED` ngay, không chạm con trỏ.

**2. Hai lượt dựng khác nhau cùng sống** (FR-018a/b, [R17](./research.md)). Đây là tình huống
cần chốt chặn thật, và nó **chưa tồn tại trong code**:

```text
trong giao dịch phát hành, dưới khoá Product:
    nếu product.betaReleaseId IS NULL → đặt con trỏ
    ngược lại:
        đọc Submission.number của bản mà betaReleaseId đang trỏ tới
        nếu number của ứng viên > number hiện tại → đặt con trỏ
        ngược lại → vẫn PUBLISHED, KHÔNG đổi con trỏ
```

Bản phát hành của lượt cũ vẫn hợp lệ và vẫn được đánh dấu đã phát hành — nó chỉ không còn là
bản hiện hành. Không xoá, không coi là lỗi.

Repo đã có sẵn đúng hai mảnh cho việc này nhưng **chưa ai nối**:
`ProductReleaseRepository.getCurrentReleaseNumber` (định nghĩa rồi, không nơi gọi) và cột
`s.number AS "submissionNumber"` mà `lockBuildingForPublication` đã chiếu sẵn kèm ghi chú
*"for the stale-release guard"*.

**Chỉ nối cho kênh riêng tư.** Kênh công khai không tự đặt con trỏ nên không có vấn đề này, và
thêm điều kiện vào đó là đổi hành vi đang chạy.
