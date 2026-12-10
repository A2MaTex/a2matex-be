import { z } from 'zod';
import { zBigIntAsNumber, zCoerceDate } from '../../shared/utils/zod.ts';
import { Profile } from '../../entities/profile.model.ts';
import { Role } from '../../entities/role.schema.ts';

export const ProfileRoleOutput = Role.pick({
  id: true,
  name: true,
});

export const ProfileOutput = Profile.pick({
  id: true,
  fullName: true,
  avatarStaticId: true,
  bio: true,
  website: true,
  twitter: true,
  linkedin: true,
  github: true,
  instagram: true,
  gender: true,
  birthday: true,
  address: true,
  phone: true,
  email: true,
  createdAt: true,
}).extend({
  // `balance` = ví MUA HÀNG (tiền nạp, không rút được). Tên giữ nguyên, nghĩa đã hẹp lại
  // sau spec 014 — phía giao diện cũ đọc nó làm "số dư của bạn" sẽ hiển thị THIẾU tiền của
  // nhà phát hành mà không báo lỗi gì.
  balance: zBigIntAsNumber(),
  // Ví BÁN HÀNG. Đặt tên theo NGUỒN GỐC chứ không theo "rút được": tài khoản bị khoá hoặc
  // chưa đạt ngưỡng tối thiểu thì vẫn không rút được, lúc đó cái tên kia sẽ nói dối.
  // Kiểu number chứ không string — bám đúng `balance` ở ngay trên, dù nhánh sổ cái dùng string.
  earningBalance: zBigIntAsNumber(),
  roles: z.array(ProfileRoleOutput),
});

const PersonalProfileFields = Profile.pick({
  fullName: true,
  avatarStaticId: true,
  bio: true,
  website: true,
  twitter: true,
  linkedin: true,
  github: true,
  instagram: true,
  gender: true,
  address: true,
  phone: true,
  email: true,
}).extend({
  fullName: z.string().min(1).max(255),
  avatarStaticId: z.uuid().nullable(),
  gender: z.string().max(20).nullable(),
  email: z.email().nullable(),
  birthday: zCoerceDate().nullable(),
});

export const UpdatePersonalProfileInput = PersonalProfileFields.partial().strict();

export const ChangePasswordInput = z
  .object({
    currentPassword: z.string().min(6).max(100),
    newPassword: z.string().min(6).max(100),
    confirmNewPassword: z.string().min(6).max(100),
  })
  .strict()
  .superRefine(({ confirmNewPassword, newPassword }, ctx) => {
    if (confirmNewPassword !== newPassword) {
      ctx.addIssue({
        code: 'custom',
        message: 'New password and confirm new password must match',
        path: ['confirmNewPassword'],
      });
    }
  });

// z.input (not z.infer/z.output) so this matches the pre-transform shape coming out of
// Prisma (balance: bigint) — the transform to `number` only applies when the response
// interceptor actually serializes the value through `ProfileOutput`.
export type ProfileOutputType = z.input<typeof ProfileOutput>;
export type UpdatePersonalProfileInputType = z.infer<typeof UpdatePersonalProfileInput>;
export type ChangePasswordInputType = z.infer<typeof ChangePasswordInput>;
