import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/** Metadata/reference only — actual bytes live in Supabase Storage via StorageService, never here. Mirrors documents/entities/document.entity.ts. */
export interface OnboardDocumentMeta {
  storagePath: string;
  name: string;
  category: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

/**
 * One row per onboarding record, upserted in place on every submit — the
 * change-request round-trip re-shows and edits the SAME row, it never inserts
 * a new one. See OnboardNotifyPublicService.submit().
 */
@Entity('onboarding_form_responses')
export class OnboardingFormResponse {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  onboardingId: string;

  @Column({ type: 'jsonb', nullable: true })
  personalDetails: Record<string, any> | null;

  @Column({ type: 'jsonb', nullable: true })
  contactInfo: Record<string, any> | null;

  @Column({ type: 'jsonb', nullable: true })
  emergencyContact: Record<string, any> | null;

  @Column({ type: 'jsonb', nullable: true })
  education: Record<string, any> | null;

  @Column({ type: 'jsonb', nullable: true })
  bankDetails: Record<string, any> | null;

  /** Null for freshers — only present for OnboardEmployeeType.EXPERIENCED. */
  @Column({ type: 'jsonb', nullable: true })
  employmentHistory: Record<string, any> | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  documents: OnboardDocumentMeta[];

  @Column({ type: 'timestamp', nullable: true })
  submittedAt: Date | null;

  /**
   * Storage path of the generated submission PDF — a path, never a public URL,
   * for the same reason Document.storagePath is (see storage.service.ts): this
   * sheet carries the candidate's bank account and address, so it is only ever
   * handed out as a short-lived signed URL to a logged-in HR user.
   *
   * Regenerated on every submit, so a change-request round-trip replaces the
   * sheet rather than leaving HR looking at the superseded version.
   */
  // `type` is explicit because the property is `string | null`: TypeORM infers
  // the column type from emitted reflection metadata, and a union type reflects
  // as `Object`, which it cannot map — the DataSource then throws
  // DataTypeNotSupportedError at startup. tsc and the unit tests pass either
  // way, so this only surfaces on a real database connection.
  @Column({ type: 'varchar', nullable: true })
  submissionPdfPath: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
