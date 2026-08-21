import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Regularization } from './entities/regularization.entity';
import { Employee } from '../employees/entities/employee.entity';
import { RegularizationsService } from './regularizations.service';
import { RegularizationsController } from './regularizations.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Regularization, Employee]),
    NotificationsModule,
    UsersModule,
  ],
  controllers: [RegularizationsController],
  providers: [RegularizationsService],
  exports: [RegularizationsService],
})
export class RegularizationsModule {}
