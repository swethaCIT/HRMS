import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * What a file is evidence OF. Finance needs both halves and they answer
 * different questions: the bill proves the money was spent, the bank statement
 * proves it left the claimant's own account (and that the account being paid is
 * theirs). Typing them means the review screen can demand both rather than
 * showing an undifferentiated pile of PDFs.
 */
export enum ExpenseAttachmentKind {
  BILL = 'bill',
  BANK_STATEMENT = 'bank_statement',
  OTHER = 'other',
}

/**
 * A file supporting one expense claim, held in Supabase Storage.
 *
 * Only the object PATH is stored, never a public URL — the same rule the
 * employee document centre follows. A bill and a bank statement are more
 * sensitive than most HR documents, and a public-bucket URL would be a
 * permanent unauthenticated link to someone's account activity. Links are
 * minted short-lived at read time, so access stays tied to being signed in and
 * expires by itself.
 */
@Entity('expense_claim_attachments')
export class ExpenseClaimAttachment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  claimId: string;

  @Column({
    type: 'enum',
    enum: ExpenseAttachmentKind,
    default: ExpenseAttachmentKind.BILL,
  })
  kind: ExpenseAttachmentKind;

  /** Path inside the storage bucket — deliberately not a URL (see class doc). */
  @Column()
  storagePath: string;

  /** Original filename, for the download link and the mail attachment name. */
  @Column()
  filename: string;

  @Column({ nullable: true })
  mimeType: string | null;

  @Column({ type: 'int', default: 0 })
  sizeBytes: number;

  /** users.id of whoever uploaded it (the claimant, in practice). */
  @Column({ nullable: true })
  uploadedById: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
