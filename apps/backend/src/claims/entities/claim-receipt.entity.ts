import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('claim_receipts')
export class ClaimReceipt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  claimId: string;

  /** Supabase storage object path (via StorageService), not a public URL. */
  @Column()
  fileUrl: string;

  @Column()
  fileName: string;

  @Column({ nullable: true })
  fileType: string;

  /** SHA-256 of the file bytes — used by duplicate-detection rules that include 'receiptHash'. */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  fileHash: string | null;

  @Column()
  uploadedBy: string;

  @CreateDateColumn()
  uploadedAt: Date;
}
