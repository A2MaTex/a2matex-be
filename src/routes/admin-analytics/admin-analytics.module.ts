import { Module } from '@nestjs/common';
import { AdminAnalyticsController } from './admin-analytics.controller.ts';
import { AdminAnalyticsRepo } from './admin-analytics.repo.ts';
import { AdminAnalyticsService } from './admin-analytics.service.ts';

// Đọc duy nhất bảng "Order". Tách khỏi wallet vì bên đó đọc "WalletTransaction": cùng là
// tiền nhưng hai nguồn sự thật khác nhau, gộp lại là mời người đọc trừ hai số cho nhau.
@Module({
  controllers: [AdminAnalyticsController],
  providers: [AdminAnalyticsService, AdminAnalyticsRepo],
})
export class AdminAnalyticsModule {}
