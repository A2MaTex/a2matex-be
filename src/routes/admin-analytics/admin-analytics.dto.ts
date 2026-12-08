import { createZodDto } from 'nestjs-zod';
import {
  GetRevenueSummaryInput,
  GetRevenueTimeseriesInput,
  GetRevenueTimeseriesOutput,
  GetTopProductsInput,
  GetTopProductsOutput,
  RevenueSummaryOutput,
} from './admin-analytics.model.ts';

export class GetRevenueSummaryInputDTO extends createZodDto(GetRevenueSummaryInput) {}

export class RevenueSummaryOutputDTO extends createZodDto(RevenueSummaryOutput) {}

export class GetTopProductsInputDTO extends createZodDto(GetTopProductsInput) {}

export class GetTopProductsOutputDTO extends createZodDto(GetTopProductsOutput) {}

export class GetRevenueTimeseriesInputDTO extends createZodDto(GetRevenueTimeseriesInput) {}

export class GetRevenueTimeseriesOutputDTO extends createZodDto(GetRevenueTimeseriesOutput) {}
