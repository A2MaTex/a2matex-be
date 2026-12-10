-- Tách ví người dùng làm hai: ví mua hàng (`Profile.balance`, tiền nạp, KHÔNG rút được) và
-- ví bán hàng (`Profile.earningBalance`, tiền kiếm được, rút được).
-- Spec: specs/014-wallet-split/ — thứ tự 7 bước dưới đây là bắt buộc, xem data-model.md.
--
-- KHÔNG dời một đồng nào. Toàn bộ số dư cũ ở nguyên ví mua hàng; ví bán hàng bắt đầu từ 0.
-- Câu UPDATE duy nhất trong file này (B5) chỉ điền nhãn cho sổ cái.

-- ============================================================================
-- B1. CHỐT CHẶN — phải là câu lệnh ĐẦU TIÊN
--
-- Tiền của đơn rút đang treo đã bị trừ khỏi ví CŨ. Sau khi tách, đường từ chối và đường tự
-- huỷ hoàn về ví BÁN HÀNG — tức là biến tiền nạp thành tiền rút được, đúng cái lỗ spec này
-- sinh ra để bịt. Dừng ở đây thì chưa có gì bị đổi và container cũ vẫn đang chạy.
-- ============================================================================
DO $$
DECLARE n int;
BEGIN
    SELECT count(*) INTO n FROM "WithdrawalRequest"
     WHERE status IN ('PENDING'::"WithdrawalRequestStatus", 'APPROVED'::"WithdrawalRequestStatus");
    IF n > 0 THEN
        RAISE EXCEPTION 'Con % don rut tien PENDING/APPROVED. Xu ly het roi hay deploy (specs/014-wallet-split FR-040).', n;
    END IF;
END $$;

-- ============================================================================
-- B2. Kiểu ví của người dùng
-- ============================================================================
CREATE TYPE "UserWalletKind" AS ENUM ('MAIN', 'EARNING');

-- ============================================================================
-- B3. Ví bán hàng trên Profile
--
-- Cột tồn tại cho MỌI người dùng, không riêng nhà phát hành: người chưa bán gì thì luôn 0.
-- Đổi lại không chỗ đọc số dư nào phải rẽ nhánh theo loại tài khoản.
-- ============================================================================
ALTER TABLE "Profile" ADD COLUMN "earningBalance" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "Profile"
    ADD CONSTRAINT "Profile_earningBalance_check" CHECK ("earningBalance" >= 0);

-- ============================================================================
-- B4. Cột ví trên sổ cái — CHƯA ràng buộc được, dữ liệu cũ đang rỗng hết
-- ============================================================================
ALTER TABLE "WalletTransaction" ADD COLUMN "userWallet" "UserWalletKind";

-- ============================================================================
-- B5. Backfill nhãn — PHẢI trước B6, nếu không ràng buộc nổ trên chính dữ liệu cũ
--
-- Mọi đồng cũ đều ở ví mua hàng, kể cả tiền đã kiếm được từ bán hàng. Đó chính là lý do
-- `userWallet` phải là cột chứ không suy từ `type`: từ đây trở đi một dòng EARNING có thể
-- thuộc ví MAIN (ghi trước hôm nay) hoặc ví EARNING (ghi sau hôm nay).
-- ============================================================================
UPDATE "WalletTransaction" SET "userWallet" = 'MAIN' WHERE "userId" IS NOT NULL;

-- ============================================================================
-- B6. Ràng buộc
-- ============================================================================

-- Cặp đôi với index ở B7. Nới cái này ra là lỗ COMMISSION trùng quay lại qua cửa index
-- phía người dùng: khoá (orderId, type, userWallet) chỉ kín khi userWallet không bao giờ rỗng.
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_userWallet_check" CHECK (
    ("userId" IS NOT NULL) = ("userWallet" IS NOT NULL)
);

-- Loại nào, chiều nào, ví nào — 9 tổ hợp thành 11.
--
-- NOT VALID, và đây là phần QUAN TRỌNG NHẤT của cả file:
--   B5 vừa gắn nhãn MAIN cho MỌI dòng cũ, kể cả EARNING / WITHDRAWAL / WITHDRAWAL_REVERSAL —
--   đúng như nó phải thế, vì migration KHÔNG dời đồng nào nên tiền cũ vẫn nằm ở ví mua hàng,
--   và phép đối soát (a) chỉ cân khi nhãn khớp chỗ tiền thật sự nằm.
--   Nhưng bảng dưới lại nói EARNING thì phải ở ví EARNING. Hai điều đó mâu thuẫn trên chính
--   dữ liệu cũ. Không có NOT VALID thì Postgres quét toàn bảng lúc ADD CONSTRAINT và ném
--   23514 trên BẤT KỲ database nào từng có một đơn bán hàng hoặc một lần rút tiền.
--   (Đã tái hiện: chỉ cần một dòng WITHDRAWAL cũ là `migrate deploy` hỏng.)
--
--   NOT VALID = không quét dòng cũ, nhưng ép đủ với MỌI INSERT/UPDATE về sau. Sổ cái là
--   ghi-một-lần (không sửa, không xoá) nên dòng cũ sẽ không bao giờ bị kiểm lại.
--   ĐỪNG chạy `VALIDATE CONSTRAINT` cho ràng buộc này — nó sẽ hỏng vì đúng lý do trên.
--
-- Ba điều ràng buộc này gánh:
--   1. PURCHASE là loại DUY NHẤT hợp lệ ở cả hai ví (FR-007).
--   2. ADMIN_GRANT/CREDIT khoá cứng vào MAIN (FR-028) — tiền tự phát hành không bao giờ
--      chạm được ví rút ra được, kể cả khi code về sau viết sai.
--   3. EARNING / WITHDRAWAL / WITHDRAWAL_REVERSAL khoá cứng vào EARNING.
ALTER TABLE "WalletTransaction" DROP CONSTRAINT "WalletTransaction_accountKind_check";
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_accountKind_check" CHECK (
       (type = 'TOPUP'
            AND direction = 'CREDIT' AND "userWallet" = 'MAIN')
    OR (type = 'ADMIN_GRANT'
            AND direction = 'CREDIT' AND "userWallet" = 'MAIN')
    OR (type = 'PURCHASE'
            AND direction = 'DEBIT'  AND "userWallet" IN ('MAIN', 'EARNING'))
    OR (type = 'EARNING'
            AND direction = 'CREDIT' AND "userWallet" = 'EARNING')
    OR (type = 'WITHDRAWAL'
            AND direction = 'DEBIT'  AND "userWallet" = 'EARNING')
    OR (type = 'WITHDRAWAL_REVERSAL'
            AND direction = 'CREDIT' AND "userWallet" = 'EARNING')
    OR (type IN ('COMMISSION', 'ISSUED_CREDIT')
            AND direction = 'CREDIT' AND "systemAccount" IS NOT NULL)
    OR (type = 'ADMIN_GRANT'
            AND direction = 'DEBIT'  AND "systemAccount" IS NOT NULL)
) NOT VALID;

-- ============================================================================
-- B7. Index — cuối cùng, vì index duy nhất chỉ dựng được khi dữ liệu đã sạch
--
-- HAI index bộ phận thay cho một khoá gộp. Lý do ở research.md R1: dòng COMMISSION có
-- "userWallet" rỗng, mà Postgres mặc định coi hai NULL là KHÁC NHAU, nên khoá gộp
-- (orderId, type, userWallet) sẽ ÂM THẦM cho phép hai dòng COMMISSION của cùng một đơn.
-- Tách hai phía ra thì mỗi index chỉ nhìn những dòng mà khoá của nó không chứa NULL —
-- và không còn phụ thuộc phiên bản Postgres như cách dùng NULLS NOT DISTINCT.
-- ============================================================================
DROP INDEX "WalletTransaction_order_type_key";

CREATE UNIQUE INDEX "WalletTransaction_order_type_wallet_key"
ON "WalletTransaction" ("orderId", type, "userWallet")
WHERE "orderId" IS NOT NULL AND "userId" IS NOT NULL;

CREATE UNIQUE INDEX "WalletTransaction_order_type_system_key"
ON "WalletTransaction" ("orderId", type)
WHERE "orderId" IS NOT NULL AND "systemAccount" IS NOT NULL;

-- Cột lọc đứng trước cột sắp xếp. Truy vấn không lọc vẫn dùng được vì "userId" vẫn dẫn đầu.
DROP INDEX "WalletTransaction_userId_createdAt_idx";

CREATE INDEX "WalletTransaction_userId_userWallet_createdAt_idx"
ON "WalletTransaction" ("userId", "userWallet", "createdAt" DESC)
WHERE "userId" IS NOT NULL;
