import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './routes/auth/auth.module.js';
import { PermissionModule } from './routes/permission/permission.module.js';
import { ProfileModule } from './routes/profile/profile.module.ts';
import { PublisherModule } from './routes/publisher/publisher.module.ts';
import { RoleModule } from './routes/role/role.module.ts';
import { TermModule } from './routes/term/term.module.ts';
import { StaticModule } from './routes/static/static.module.ts';
import { TopUpModule } from './routes/topup/topup.module.ts';
import { LauncherReleaseModule } from './routes/launcher-release/launcher-release.module.ts';
import { StudioReleaseModule } from './routes/studio-release/studio-release.module.ts';
import { SystemSettingModule } from './routes/system-setting/system-setting.module.ts';
import { PublisherEarningModule } from './routes/publisher-earning/publisher-earning.module.ts';
import { NodeCatalogModule } from './routes/node-catalog/node-catalog.module.ts';
import { ProjectModule } from './routes/project/project.module.ts';
import { ProjectDraftModule } from './routes/project-draft/project-draft.module.ts';
import { PrivateBetaModule } from './routes/private-beta/private-beta.module.ts';
import { SubmissionModule } from './routes/submission/submission.module.ts';
import { SubmissionReviewModule } from './routes/submission-review/submission-review.module.ts';
import { ProductModule } from './routes/product/product.module.ts';
import { ProductOfferModule } from './routes/product-offer/product-offer.module.ts';
import { EntitlementModule } from './routes/entitlement/entitlement.module.ts';
import { ExecutionAuthorizationModule } from './routes/execution-authorization/execution-authorization.module.ts';
import { OrderModule } from './routes/order/order.module.ts';
import { ReportModule } from './routes/report/report.module.ts';
import { WalletModule } from './routes/wallet/wallet.module.ts';
import { WithdrawalModule } from './routes/withdrawal/withdrawal.module.ts';
import { WorkflowValidationModule } from './routes/workflow-validation/workflow-validation.module.ts';
import { WorkflowCompilerModule } from './routes/workflow-compiler/workflow-compiler.module.ts';
import { UserModule } from './routes/user/user.module.ts';
import { CatchEverythingFilter } from './shared/filters/catch-everything.filter.js';
import { HttpExceptionFilter } from './shared/filters/http-exception.filter.js';
import { AuthenticationGuard } from './shared/guards/authentication.guard.js';
import { CustomZodSerializerInterceptor } from './shared/interceptors/custom-zod.interceptor.js';
import { RequestLoggingMiddleware } from './shared/middlewares/request-logging.middleware.ts';
import { TransformInterceptor } from './shared/interceptors/transform.interceptor.js';
import CustomZodValidationPipe from './shared/pipes/custom-zod-validation.pipe.js';
import { SharedModule } from './shared/shared.module.js';
import { ConfigModule } from '@nestjs/config';
import { ProductReleaseModule } from './routes/product-release/product-release.module.ts';
import { LauncherModule } from './routes/launcher/launcher.module.ts';
import { AdminAnalyticsModule } from './routes/admin-analytics/admin-analytics.module.ts';

@Module({
  imports: [
    AuthModule,
    PermissionModule,
    ProfileModule,
    PublisherModule,
    RoleModule,
    TermModule,
    StaticModule,
    TopUpModule,
    LauncherReleaseModule,
    StudioReleaseModule,
    SystemSettingModule,
    PublisherEarningModule,
    NodeCatalogModule,
    ProjectModule,
    ProjectDraftModule,
    ProductModule,
    ProductOfferModule,
    EntitlementModule,
    OrderModule,
    ReportModule,
    ExecutionAuthorizationModule,
    WalletModule,
    WithdrawalModule,
    SubmissionModule,
    PrivateBetaModule,
    SubmissionReviewModule,
    WorkflowValidationModule,
    WorkflowCompilerModule,
    UserModule,
    SharedModule,
    ProductReleaseModule,
    LauncherModule,
    AdminAnalyticsModule,
    ConfigModule.forRoot({
      isGlobal: true,
    }),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    RequestLoggingMiddleware,
    AuthenticationGuard,
    // Guards run before controllers and decide whether the request can reach the API handler.
    {
      provide: APP_GUARD,
      useExisting: AuthenticationGuard,
    },
    // Pipes validate and transform incoming request data before it reaches controller methods.
    {
      provide: APP_PIPE,
      useClass: CustomZodValidationPipe,
    },
    // Interceptors wrap handler execution for serialization and response shaping.
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: CustomZodSerializerInterceptor,
    },
    // Filters convert thrown errors into consistent HTTP responses.
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_FILTER,
      useClass: CatchEverythingFilter,
    },
  ],
})
export class AppModule {}
