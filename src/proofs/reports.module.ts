import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { REPORT_ANCHOR_QUEUE } from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { ReportsService } from './reports.service';

/**
 * Imported (through AnalyzeModule) only when `CONCORDIUM_ENABLED=true`, so the
 * anchor queue does not exist with the flag off.
 */
@Module({
  imports: [
    QueueModule,
    BullModule.registerQueue({ name: REPORT_ANCHOR_QUEUE }),
  ],
  providers: [ReportsService],
  exports: [ReportsService, BullModule],
})
export class ReportsModule {}
