# Quickstart: Nghiệm thu chia sẻ bản dùng thử riêng tư

**Spec**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Ngày**: 2026-12-15

Hướng dẫn chạy và nghiệm thu. **Không chứa mã cài đặt** — phần đó thuộc `tasks.md`.

> **Cổng chặn đã gỡ.** Bước 2 đã chạy thật ngày 2026-12-16 trên PostgreSQL 17.12 và mọi khẳng
> định đều đúng — kèm **một phát hiện mới** không có trong bản thiết kế nào trước đó: giá trị
> thêm vào một enum đang có **không dùng được trong cùng transaction**, nên migration tách làm
> hai file ([R20](./research.md)).
>
> Bước 1 vẫn phải làm trước khi viết code, và cái bẫy `.env` trong đó là thật — đã gặp lại ở
> chính phiên đo này.

---

## Bước 1 — Dựng môi trường cục bộ

```bash
npm install
cp .env.example .env          # bỏ qua nếu đã có
npm run compose-up
npm run prisma:generate
npm run prisma:migrate:deploy
npm run seed:roles
npm run seed:permissions
npm run seed:settings
```

**Bẫy đã biết, và đã gặp lại ngày 2026-12-16**: `.env` cục bộ để `POSTGRES_HOST=db.a2matex.com`
— cơ sở dữ liệu **dùng chung** — trong khi `DATABASE_URL` trỏ `localhost`.

```bash
grep -E '^(POSTGRES_HOST|DATABASE_URL)=' .env
```

May là `tools/docker-compose.yaml` **không đọc** `POSTGRES_HOST` (chỉ dùng `POSTGRES_PORT`,
`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`), nên `compose-up` vẫn dựng container cục
bộ đúng. Nhưng **bất kỳ script nào đọc `POSTGRES_HOST`** sẽ đi thẳng tới cơ sở dữ liệu dùng
chung.

Trước khi chạy bất cứ lệnh migrate hay seed nào, xác minh biến mà lệnh đó thực sự dùng — đừng
suy từ tên biến. Nguyên tắc III của constitution cấm sửa schema dùng chung ngoài quy trình.

---

## Bước 2 — Các hành vi PostgreSQL mà plan dựa vào ✅ ĐÃ ĐO

> **Đã chạy ngày 2026-12-16 trên PostgreSQL 17.12** — kết quả đầy đủ ở
> [research.md](./research.md) mục Tổng kết phép đo. **Không còn là cổng chặn.**
>
> Giữ lại các lệnh dưới đây để chạy lại khi đổi phiên bản PostgreSQL, hoặc khi cần xác minh
> trên một môi trường khác.
>
> Cách chạy không chạm dữ liệu dự án — container nháp, không volume, không cổng, tự xoá:
>
> ```bash
> docker run --rm -d --name probe -e POSTGRES_PASSWORD=probe -e POSTGRES_DB=probe postgres:17-alpine
> docker exec -i probe psql -U postgres -d probe   # nhớ -i, không có thì psql không nhận stdin
> docker stop probe
> ```

### 2a — `ON CONFLICT` hai cột thất bại khi khoá có ba cột ([R3](./research.md))

```sql
CREATE TABLE _probe_a (a int, b int, c text, v int);
CREATE UNIQUE INDEX ON _probe_a (a, b, c);

INSERT INTO _probe_a VALUES (1, 1, 'PUBLIC', 1)
  ON CONFLICT (a, b) DO UPDATE SET v = 2;
```

**Kỳ vọng**: lỗi `42P10` — *there is no unique or exclusion constraint matching the ON CONFLICT
specification*.

**Nếu lệnh trên CHẠY ĐƯỢC**: dừng lại và báo. Toàn bộ kế hoạch kiểm toán `entitlement.repo.ts:372`
dựa trên việc nó thất bại; nếu nó không thất bại thì lỗi sẽ im lặng hơn, không phải nhẹ hơn.

```sql
DROP TABLE _probe_a;
```

### 2b — Giá trị rỗng vô hiệu hoá khoá duy nhất ([R4](./research.md))

```sql
CREATE TABLE _probe_b (a int, b int, c text);
CREATE UNIQUE INDEX ON _probe_b (a, b, c);

INSERT INTO _probe_b VALUES (1, 1, NULL);
INSERT INTO _probe_b VALUES (1, 1, NULL);   -- lọt qua, vì NULL <> NULL
SELECT count(*) FROM _probe_b;              -- kỳ vọng: 2
```

**Kỳ vọng**: cả hai lệnh chèn thành công, `count = 2`.

Đây là lý do `Entitlement.channel` phải `NOT NULL`. Nếu kết quả là `1` (tức phiên bản
PostgreSQL này coi hai NULL là trùng), ghi lại và báo — kết luận không đổi nhưng lý do thì đổi.

```sql
DROP TABLE _probe_b;
```

---

## Bước 3 — Migration áp sạch trên cơ sở dữ liệu rỗng

Nguyên tắc III của constitution. Dùng một cơ sở dữ liệu nháp, **không** dùng cơ sở dữ liệu đang
có dữ liệu.

```bash
# tạo DB nháp trong container, rồi:
DATABASE_URL="<url DB nháp>" npm run prisma:migrate:deploy
```

**Kỳ vọng**: mọi migration áp xong, không lỗi.

Kiểm tra không còn lệch giữa schema và cơ sở dữ liệu:

```bash
npx prisma migrate diff --config prisma7.config.ts \
  --from-config-datasource --to-schema prisma/schema.prisma --exit-code
# kỳ vọng: mã thoát 0, "No difference detected"
```

**Bẫy đã biết**: `migrate deploy` có thể báo "up to date" trong khi cơ sở dữ liệu thiếu cột.
Lệnh `migrate diff` ở trên là cách duy nhất phát hiện, đừng tin câu "up to date".

### 3a — Khẳng định cả HAI khoá duy nhất đã đổi

```sql
-- kỳ vọng: KHÔNG còn chỉ mục cũ, CÓ chỉ mục bộ phận mới
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'WorkflowRevision' AND indexdef LIKE '%sourceDraftVersion%';
-- phải thấy: ... WHERE (type = 'PUBLIC'::"ReleaseChannel")
-- KHÔNG được còn: WorkflowRevision_project_draftVersion_key (bản không điều kiện)

SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'Entitlement' AND indexdef LIKE '%customerId%';
-- phải thấy khoá ba cột (customerId, productId, channel)
```

### 3b — Khẳng định thứ tự trong migration `Entitlement`

Đọc file migration vừa tạo và kiểm tra bằng mắt đúng thứ tự này
([data-model.md](./data-model.md) mục 5):

```text
1. ADD COLUMN channel ... NOT NULL DEFAULT 'PUBLIC'
2. DROP  khoá cũ ("customerId", "productId")
3. CREATE khoá mới ("customerId", "productId", channel)
```

Bước 1 **phải** đứng trước bước 2. Đảo thứ tự tạo ra một cửa sổ bảng mất ràng buộc chống trùng,
và trên production cửa sổ đó nằm giữa lúc deploy.

---

## Bước 4 — Kiểm toán đường mua hàng CHƯA gãy

Chạy **ngay sau** khi migration áp xong, **trước** mọi công việc tính năng.

```bash
npm run build     # bắt nhóm A: khoá ghép Prisma đổi tên
```

**Kỳ vọng**: lỗi biên dịch ở `entitlement.repo.ts:278` (`customerId_productId`). Đây là **tin
tốt** — TypeScript đang làm việc của nó. Sửa rồi chạy lại.

Nhóm B không có lưới an toàn nào. Phải chạy thật:

```bash
npm run test -- entitlement order
```

Và một lượt mua hàng thật trên môi trường cục bộ: tạo người dùng, nạp ví, mua một sản phẩm.

**Kỳ vọng**: mua thành công, quyền được tạo với `channel = PUBLIC`, `grantSource = ORDER`.

**Nếu lượt mua trả lỗi 500**: gần như chắc chắn là `ON CONFLICT` ở
`entitlement.repo.ts:372` chưa được cập nhật. Log ứng dụng chỉ in `error.name`, nên đọc log
PostgreSQL để thấy mã `42P10`.

---

## Bước 5 — Luồng chính, từ đầu đến cuối

Cần ba tiến trình chạy song song:

```bash
npm run start:dev           # API
npm run start:consumer:dev  # xử lý nền — thiếu cái này thì build không bao giờ chạy
```

### 5a — Dựng bản dùng thử

1. Đăng nhập bằng tài khoản publisher đang hoạt động, có một dự án với workflow hợp lệ.
2. `POST /submissions` với `type: "PRIVATE"` và `projectId`, không có `productId`.
3. **Kỳ vọng**: `202` kèm định danh lượt dựng.

Kiểm tra trong cơ sở dữ liệu:

| Kiểm | Kỳ vọng |
|---|---|
| `Product` của dự án | Vừa được tạo, `status = DRAFT`, `slug IS NULL` |
| `Submission.type` | `PRIVATE` |
| `Submission.status` sau khi quét | `APPROVED` — **không** dừng ở `READY_FOR_REVIEW` |
| `ProductRelease.type` | `PRIVATE` |
| `ProductRelease.version` | Khớp `^\d+\.\d+\.\d+-beta\.\d+$` |
| `Product.betaReleaseId` | Trỏ vào bản phát hành vừa tạo |
| `Product.currentReleaseId` | **Vẫn NULL** — con trỏ công khai không bị chạm |

### 5b — Metadata rỗng không chặn được build

Khẳng định quyết định #4: sản phẩm không có mô tả, không có icon vẫn dựng được.

```sql
SELECT name, slug, "shortDescription", description FROM "Product" WHERE id = '<productId>';
-- kỳ vọng: name có giá trị (lấy từ tên dự án), ba cột còn lại NULL
```

### 5c — Tên tệp gói không chứa chữ "null"

Bẫy ở [R2](./research.md): tên tệp ghép từ `slug`, mà slug rỗng.

```sql
SELECT s."originalName" FROM "Static" s
JOIN "ProductRelease" pr ON pr."packageStaticId" = s.id
WHERE pr.id = '<betaReleaseId>';
-- kỳ vọng: <productId>-0.0.1-beta.1.a2m
-- SAI nếu thấy:  null-0.0.1-beta.1.a2m
```

### 5c-bis — Cùng một phiên bản nháp dùng được cho cả hai kênh

Khẳng định FR-008a. Đây là ca mà bản spec đầu **bỏ sót** ([R14](./research.md)).

1. Build bản dùng thử từ draft v12 (đã làm ở 5a).
2. **Không sửa gì, không sync thêm.** Submit chính draft v12 đó lên chợ.
3. **Kỳ vọng**: submit thành công.

```sql
SELECT type, "sourceDraftVersion" FROM "WorkflowRevision"
WHERE "projectId" = '<projectId>' ORDER BY "createdAt";
-- kỳ vọng: 2 dòng, cùng sourceDraftVersion = 12, type khác nhau PRIVATE / PUBLIC
```

4. Submit **lần hai** cùng draft v12 lên chợ.
5. **Kỳ vọng**: bị chặn — luật cũ của kênh công khai còn nguyên (FR-008b).

Nếu bước 2 trả lỗi, chỉ mục bộ phận chưa được tạo đúng hoặc `type` chưa được truyền xuống
`createFromDraft`.

### 5d — Mời và chấp nhận

1. `POST /products/:productId/invitations` với email của một tài khoản khách hàng khác.
2. Kiểm tra thư đã gửi tới người nhận.
3. Đăng nhập bằng tài khoản đó, `GET /invitations/me` → thấy lời mời.
4. `POST /invitations/:id/accept`.

| Kiểm | Kỳ vọng |
|---|---|
| `Entitlement.channel` | `PRIVATE` |
| `Entitlement.grantSource` | `PRIVATE_SHARE` |
| **`Entitlement.grantedById`** | **`NULL`** — ràng buộc kiểm tra ép ([R15](./research.md)) |
| `Entitlement.grantSnapshot` | Chứa `invitationId` và `senderId` |
| `Entitlement.startsAt` / `expiresAt` | Khớp đúng hai mốc publisher đã nhập |
| `Invitation.status` | `ACCEPTED`, `acceptedAt` có giá trị |

Nếu bước chấp nhận trả 500, nghi ngay `grantedById`: `Entitlement_granted_by_check` là tương
đương hai chiều, nên ghi người gửi vào đó sẽ hỏng lúc chạy. Log ứng dụng chỉ in `error.name`,
phải đọc log PostgreSQL để thấy tên ràng buộc.

### 5e — Tải và chạy

1. `GET /launcher/beta-products` bằng tài khoản người nhận → thấy sản phẩm, `accessSource =
   "INVITATION"`.
2. Tải gói qua `GET /statics/files/:staticId/download-url` → thành công.
3. Xin phiên chạy cho bản dùng thử hiện hành → thành công.

### 5f — Chủ sở hữu không cần lời mời

`GET /launcher/beta-products` bằng tài khoản **publisher** → thấy sản phẩm của mình,
`accessSource = "OWNER"`, `entitlement` là `null` (FR-049b).

---

## Bước 6 — Bốn tổ hợp cách ly kênh

Đây là phần dễ sai nhất ([R10](./research.md), [R11](./research.md)). Mỗi dòng một ca kiểm
riêng, **không gộp**.

Chuẩn bị: một sản phẩm vừa có bản công khai đã phát hành, vừa có bản dùng thử.

| # | Người gọi giữ | Xin truy cập | Kỳ vọng | FR |
|---|---|---|---|---|
| 1 | Quyền PUBLIC (đã mua) | Bản công khai | **Cho qua** | FR-057 |
| 2 | Quyền PUBLIC (đã mua) | Bản dùng thử | **403** | FR-023 |
| 3 | Quyền PRIVATE | Bản dùng thử hiện hành | **Cho qua** | FR-022 |
| 4 | Quyền PRIVATE | Bản dùng thử **cũ** | **403** | FR-022 |
| 5 | Quyền PRIVATE | Bản công khai | **403** | FR-023 |
| 6 | Publisher **khác** | Bản dùng thử của người ta | **403** | FR-049c |

Mỗi ca chạy ở **cả hai cửa**: tải gói và cấp phiên chạy. Mười hai phép kiểm, không phải sáu.

Ca 6 là ca dễ bỏ sót nhất: nhánh hiện tại trong `assertPackageFileAccess` cho qua **mọi** caller
có scope khác `null`, tức mọi publisher ([R11](./research.md)).

### 6a — Người giữ cả hai quyền

Một người vừa mua sản phẩm vừa được mời dùng thử:

```sql
SELECT channel, "grantSource", status, "expiresAt" FROM "Entitlement"
WHERE "customerId" = '<userId>' AND "productId" = '<productId>';
-- kỳ vọng: ĐÚNG HAI dòng, một PUBLIC/ORDER, một PRIVATE/PRIVATE_SHARE
-- cả hai còn nguyên hạn — không dòng nào bị ghi đè
```

Đây là bằng chứng trực tiếp cho FR-020 và SC-007.

---

## Bước 7 — Dựng bản thứ hai và thu dọn bản cũ

1. Dựng thêm một bản dùng thử cho cùng sản phẩm.
2. **Kỳ vọng**: phiên bản tăng, hậu tố bằng đúng `Submission.number` của lượt mới.

```sql
SELECT pr.version, s.number FROM "ProductRelease" pr
JOIN "Submission" s ON s.id = pr."submissionId"
WHERE pr."productId" = '<productId>' AND pr.type = 'PRIVATE'
ORDER BY s.number;
-- kỳ vọng: version LUÔN kết thúc bằng "-beta.<number>" của chính dòng đó
```

**Không** kỳ vọng số liên tục. Nếu xen giữa có lượt dựng công khai hoặc lượt quét chết, số hiệu
bản dùng thử sẽ nhảy cóc — đó là hành vi đúng ([R19](./research.md)). Thấy `beta.1` rồi `beta.4`
là bình thường; thấy hai dòng cùng `beta.N` mới là lỗi.

| Kiểm | Kỳ vọng |
|---|---|
| `Product.betaReleaseId` | Trỏ vào bản mới |
| Bản cũ: `disabledAt` | Có giá trị |
| Bản cũ: `packageStaticId` | `NULL` |
| Bản cũ: **row `ProductRelease`** | **Vẫn tồn tại** — không bị xoá |
| Tệp trên kho lưu trữ | Đã bị xoá |
| Người được mời | Thấy bản mới mà không cần mời lại (FR-049a) |

### 7b — Hai lượt dựng song song không đẩy con trỏ lùi

Khẳng định FR-018a. Đây là ca bản plan đầu **tuyên bố đã xử lý mà chưa** ([R17](./research.md)).

1. Dựng bản dùng thử, chờ tới khi lượt đó đạt `APPROVED` nhưng **chưa phát hành xong** — chặn
   tạm kho lưu trữ để giữ nó ở khâu tải lên.
2. Bấm Build lần nữa. Lượt thứ hai được chấp nhận vì `APPROVED` không nằm trong các trạng thái
   "đang mở".
3. Cho lượt **thứ hai** phát hành xong trước.
4. Mở lại kho lưu trữ cho lượt **thứ nhất** (cũ hơn) phát hành.

| Kiểm | Kỳ vọng |
|---|---|
| Hai lượt có **số hiệu phiên bản khác nhau** | ✅ — nếu trùng, số hiệu đang sinh từ số bản phát hành thay vì `Submission.number` ([R19](./research.md)) |
| Release của lượt thứ nhất | `PUBLISHED` — là bản dựng hợp lệ |
| `Product.betaReleaseId` | Vẫn trỏ vào **lượt thứ hai** |
| Thư viện bản dùng thử | Hiện phiên bản của lượt thứ hai |

Hai cách hỏng khác nhau, đừng lẫn:

- **Lượt thứ hai gãy ở `createRelease` vì trùng phiên bản** → số hiệu đang sinh sai nguồn. Lỗi
  xuất hiện **sau khi đã quét và đóng gói xong**, và thông báo chỉ là vi phạm khoá duy nhất.
- **Con trỏ quay về lượt thứ nhất** → chốt chặn so `Submission.number` chưa được nối.

### 7a — Khoá ngoại thật sự chặn xoá bản ghi

Khẳng định lý do của quyết định #8 ([R8](./research.md)):

```sql
-- chạy trên DB nháp, với một release đã có ExecutionLease trỏ tới
DELETE FROM "ProductRelease" WHERE id = '<releaseId đã có lease>';
-- kỳ vọng: lỗi khoá ngoại 23503
```

Nếu lệnh này **chạy được**, quyết định #8 dựa trên tiền đề sai và phải xem lại.

---

## Bước 8 — Thư báo kết quả

| Ca | Cách tạo | Kỳ vọng |
|---|---|---|
| Workflow sai | Dựng từ workflow cố ý thiếu ràng buộc | Thư đến **ngay**, kèm danh sách lỗi |
| Đóng gói hỏng | Chặn kho lưu trữ tới khi hết lượt | Thư báo hỏng |
| Thành công | Luồng ở Bước 5 | Thư kèm số hiệu phiên bản |
| Lỗi hạ tầng khi quét | Chặn cơ sở dữ liệu giữa lúc quét | **Không thư nào** — đã bỏ mẫu này |

### 8c — Quét hỏng vì hạ tầng KHÔNG khoá publisher khỏi lượt dựng sau

Khẳng định FR-008c. Đây là ca bản spec trước **bỏ sót hoàn toàn**, và tài liệu v3 chọn sống
chung với nó (KL-02).

1. Dựng bản dùng thử, chặn cơ sở dữ liệu giữa lúc quét để ném lỗi hạ tầng.
2. Để hết cả 5 lượt thử trong bộ nhớ. Thông điệp vào hàng đợi lỗi.

```sql
SELECT status, "scanStatus" FROM "Submission" WHERE id = '<submissionId>';
-- kỳ vọng: PENDING_SCAN / ERROR  — lượt dựng chết nằm lại
```

3. Mở lại cơ sở dữ liệu. **Bấm Build lần nữa.**
4. **Kỳ vọng**: lượt dựng mới được chấp nhận, không trả 409.

Nếu bị 409, điều kiện `scanStatus IN (QUEUED, RUNNING)` chưa được thêm vào nhánh riêng tư, và
publisher sẽ bị khoá khỏi chức năng dựng bản cho tới khi có admin can thiệp.

5. Kiểm nhánh công khai **không** bị nới theo:

```sql
-- submission PUBLIC ở PENDING_SCAN/ERROR vẫn phải chặn submit công khai tiếp theo
```

### 8a-bis — Giao lại sau khi quét đã chung cuộc vẫn phải chấp nhận và phát thông điệp dựng

Ca kiểm **bắt buộc**, không được bỏ. Đây là bất biến dễ vỡ nhất của kiến trúc đã chọn
([R18](./research.md)).

1. Cho một lượt dựng riêng tư quét xong, trạng thái quét đạt `PASSED`.
2. Chặn kho lưu trữ hoặc Kafka để bước phát thông điệp dựng **hỏng**.
3. Kafka giao lại thông điệp quét. `run()` lúc này trả `ALREADY_DONE`.

| Kiểm | Kỳ vọng |
|---|---|
| Có quét lại không | **Không** — `scanAttempt` không tăng |
| Lượt dựng | Chuyển `APPROVED` |
| Thông điệp dựng | **Được phát lại** |

Nếu lượt dựng kẹt ở `READY_FOR_REVIEW` hoặc `APPROVED` mà không có thông điệp dựng nào, handler
đang chỉ gọi bước hậu-quét khi kết quả là `COMPLETED`. Khác luồng công khai, **không có admin
nào để bấm duyệt lại** — lượt dựng đó chết lặng lẽ.

### 8a — Giao lại thông điệp không sinh thư thứ hai

Phát lại đúng thông điệp Kafka đó một lần nữa.

**Kỳ vọng**: **không** thư thứ hai (FR-054). `idempotencyKey` của Resend chặn.

Đếm thư trong bảng điều khiển Resend, không đếm bằng log ứng dụng — log ghi lúc *gọi*, không
phải lúc *gửi*.

### 8b — Luồng công khai không phát sinh thư mới

Dựng một bản **công khai** hỏng.

**Kỳ vọng**: hành vi thư y như trước khi có tính năng này (FR-056).

---

## Bước 9 — Không hồi quy luồng công khai

Ca quan trọng nhất của cả bản nghiệm thu.

| Kiểm | Kỳ vọng |
|---|---|
| Submit công khai → quét sạch | Dừng ở `READY_FOR_REVIEW`, **chờ admin**, không tự chấp nhận |
| Admin duyệt | Dựng bản và phát hành như trước |
| `Product.currentReleaseId` | Cập nhật đúng, `betaReleaseId` không bị chạm |
| `GET /launcher/products` | Bản dùng thử **không** xuất hiện |
| Mua hàng | Thành công, quyền `PUBLIC`/`ORDER` |
| Đối soát doanh thu | Quyền `PRIVATE_SHARE` **không** xuất hiện (SC-005) |

Dòng đầu là lý do tồn tại của bước này: nhánh tự chấp nhận cho luồng riêng tư nằm ngay cạnh
đường admin duyệt ([R5](./research.md)). Sửa nhầm nhánh là bỏ mất bước duyệt của chợ mà không
ai phát hiện cho tới khi một sản phẩm chưa duyệt lên chợ.

```bash
npm run test -- submission-review
```

---

## Bước 10 — Cổng chất lượng

Nguyên tắc IV của constitution. Cả ba phải xanh, không dùng `--no-verify`.

```bash
npm run lint
npm run test
npm run build
```

**Bẫy khi viết test** ([R12](./research.md)): file test nào chạm model của tính năng này phải
`vi.mock('.../system.constant.ts')` ở đầu file. Thiếu nó, `config.ts` gọi `process.exit(1)` khi
thiếu `.env` và **chết cả file test** trên CI — không phải trượt một ca, và thông báo lỗi không
chỉ về nguyên nhân.

Test chạm cơ sở dữ liệu thật đặt tên `*.local.spec.ts` theo quy ước sẵn có.

---

## Bước 11 — Nghiệm thu trên bản dựng thật

```bash
npm run build
npm run start:prod
npm run start:consumer:prod
```

Chạy lại Bước 5 trên bản `dist`.

**Vì sao bắt buộc**: `start:dev` dùng `tsx`, không phát sinh siêu dữ liệu decorator, nên **DTO
không được xác thực**. Một thân yêu cầu riêng tư gửi kèm trường chỉ dành cho luồng công khai sẽ
lọt ở `start:dev` và bị từ chối trên production. Nghiệm thu ở `start:dev` không chứng minh được
gì về xác thực đầu vào.

---

## Bước 12 — Seed phân quyền

Nguyên tắc II của constitution, FR-058. Tám permission mới
([contracts](./contracts/private-beta-api.md) mục 1).

```bash
npm run seed:permissions
```

Sau khi seed, **phải xoá cache role-permission**, nếu không route mới trả 403 cho tất cả, kể cả
admin. Đây là bug đã xảy ra thật trong repo này.

Kiểm trước khi seed trên môi trường có dữ liệu thật:

```sql
-- Permission trùng path là CẶP SCOPE, không phải bản ghi trùng.
-- NULL = không giới hạn, OWN = chỉ của mình. Xoá nhầm là nâng quyền.
SELECT path, method, scope FROM "Permission" WHERE path LIKE '%invitation%';
```

Luôn `SELECT` cột `scope` trước khi đụng vào bảng này.
