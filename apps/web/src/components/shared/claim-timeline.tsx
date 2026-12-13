import { CheckCircle2, Circle, Clock, ShieldAlert } from 'lucide-react';
import type { ReactElement } from 'react';
import { cn } from '../../lib/utils.js';

export interface ClaimTimelineProps {
  readonly status: string;
  readonly trigger: string;
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly waitingPeriodEndsAt: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
}

interface TimelineStep {
  readonly title: string;
  readonly detail: string;
  readonly state: 'done' | 'active' | 'pending' | 'blocked';
}

function formatDate(iso: string | null): string {
  if (!iso) return 'Pending';
  return new Date(iso).toLocaleString();
}

function computeDaysLeft(endsAt: string | null): string | null {
  if (!endsAt) return null;
  const diffMs = new Date(endsAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Waiting period elapsed (awaiting release job)';
  const days = Math.ceil(diffMs / 86_400_000);
  return `${String(days)} day${days === 1 ? '' : 's'} remaining`;
}

export function ClaimTimeline(props: ClaimTimelineProps): ReactElement {
  const { status, trigger, createdAt, submittedAt, waitingPeriodEndsAt, decidedAt, decisionNote } =
    props;

  const isTerminalFailure =
    status === 'REJECTED' ||
    status === 'CONTESTED' ||
    status === 'REVOKED' ||
    status === 'WITHDRAWN';

  const steps: TimelineStep[] = [
    {
      title: 'Claim Filed',
      detail: `Created ${formatDate(createdAt)} (${trigger.toLowerCase()} trigger)`,
      state: status === 'DRAFT' ? 'active' : 'done',
    },
    {
      title: 'Document Verification',
      detail: submittedAt
        ? `Submitted ${formatDate(submittedAt)} — OCR, QR & issuer checks run automatically`
        : 'Upload supporting documents and submit the claim for review',
      state:
        status === 'DRAFT'
          ? 'pending'
          : status === 'SUBMITTED'
            ? 'active'
            : isTerminalFailure && !decidedAt
              ? 'blocked'
              : 'done',
    },
    {
      title: 'Verifier Review',
      detail:
        status === 'NEEDS_INFO'
          ? `Additional info requested${decisionNote ? `: ${decisionNote}` : ''}`
          : status === 'REJECTED'
            ? `Rejected${decisionNote ? `: ${decisionNote}` : ''}`
            : decidedAt
              ? `Reviewed ${formatDate(decidedAt)}`
              : 'Human verifier reviews advisory signals and original documents',
      state:
        status === 'UNDER_REVIEW' || status === 'NEEDS_INFO'
          ? 'active'
          : status === 'REJECTED'
            ? 'blocked'
            : status === 'WAITING_PERIOD' ||
                status === 'RELEASED' ||
                status === 'CONTESTED' ||
                status === 'EXPIRED' ||
                status === 'REVOKED'
              ? 'done'
              : 'pending',
    },
    {
      title: 'Mandatory Waiting Period',
      detail: waitingPeriodEndsAt
        ? `${computeDaysLeft(waitingPeriodEndsAt) ?? ''} (until ${formatDate(waitingPeriodEndsAt)}) — owner is notified and can contest`
        : 'After verifier approval, the owner receives a contest window (3–30 days)',
      state:
        status === 'WAITING_PERIOD'
          ? 'active'
          : status === 'CONTESTED'
            ? 'blocked'
            : status === 'RELEASED' || status === 'EXPIRED' || status === 'REVOKED'
              ? 'done'
              : 'pending',
    },
    {
      title:
        trigger === 'INCAPACITY'
          ? 'Time-Boxed Policy Execution & Expiry'
          : 'Policy Execution & Evidence',
      detail:
        status === 'RELEASED'
          ? 'Designated assets unlocked according to grant schedules; evidence PDF ready'
          : status === 'REVOKED'
            ? 'Incapacity releases revoked by owner/admin; evidence PDF updated'
            : status === 'EXPIRED'
              ? 'All incapacity release windows expired automatically'
              : status === 'CONTESTED'
                ? 'Frozen because the account owner contested the claim'
                : 'Staged release grants unlock after waiting period and evidence PDF is generated',
      state:
        status === 'RELEASED'
          ? 'done'
          : status === 'CONTESTED' || status === 'REVOKED'
            ? 'blocked'
            : status === 'EXPIRED'
              ? 'done'
              : 'pending',
    },
  ];

  return (
    <ol className="space-y-4" aria-label="Claim lifecycle timeline">
      {steps.map((step, index) => (
        <li key={step.title} className="relative flex gap-3">
          {index < steps.length - 1 ? (
            <span
              className={cn(
                'absolute top-6 left-2.5 h-full w-0.5',
                step.state === 'done' ? 'bg-emerald-300' : 'bg-slate-200',
              )}
              aria-hidden="true"
            />
          ) : null}
          <span className="relative z-10 mt-0.5 bg-white">
            {step.state === 'done' ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            ) : step.state === 'active' ? (
              <Clock className="h-5 w-5 text-indigo-600" aria-hidden="true" />
            ) : step.state === 'blocked' ? (
              <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
            ) : (
              <Circle className="h-5 w-5 text-slate-300" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1 pb-1">
            <p className="text-sm font-semibold text-slate-900">{step.title}</p>
            <p className="text-xs leading-relaxed text-slate-600">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
