import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import envConfig from '../../shared/config.ts';
import { SharedUserRepository } from '../../shared/repositories/shared-user.repo.ts';
import type { LauncherBetaListOutputType, LauncherProductListOutputType } from './launcher.model.ts';
import { LauncherRepo } from './launcher.repo.ts';

@Injectable()
export class LauncherService {
  private readonly logger = new Logger(LauncherService.name);

  constructor(
    @Inject(LauncherRepo) private readonly launcherRepo: LauncherRepo,
    @Inject(SharedUserRepository) private readonly sharedUserRepo: SharedUserRepository,
  ) {}

  async getProductList(userId: string): Promise<LauncherProductListOutputType> {
    const hasCustomer = await this.sharedUserRepo.hasActiveCustomer(userId);
    if (!hasCustomer) {
      this.logger.warn(
        `Launcher product list rejected: no active Customer account userId=${userId}`,
      );
      throw new ForbiddenException('Error.CustomerAccountRequired');
    }

    const items = await this.launcherRepo.listForCustomer(userId, envConfig.API_PREFIX);
    return { items };
  }

  // The Customer gate applies per branch, not to the route: a Publisher reaches their own
  // beta through ownership and may hold no Customer account (FR-049b). Neither branch means
  // an empty list, not a 403 — a 403 would confirm the product exists.
  async getBetaProductList(userId: string): Promise<LauncherBetaListOutputType> {
    const [items, hasCustomer] = await Promise.all([
      this.launcherRepo.listBetaForUser(userId, envConfig.API_PREFIX),
      this.sharedUserRepo.hasActiveCustomer(userId),
    ]);

    return { items: hasCustomer ? items : items.filter((item) => item.accessSource === 'OWNER') };
  }
}
