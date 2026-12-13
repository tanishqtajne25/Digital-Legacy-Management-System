import type { ReactElement } from 'react';
import { Badge } from '../ui/primitives.js';

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'indigo';

function mapClaimStatus(status: string): { readonly label: string; readonly tone: BadgeTone } {
  switch (status) {
    case 'RELEASED':
      return { label: 'Released', tone: 'success' };
    case 'WAITING_PERIOD':
      return { label: 'Waiting Period', tone: 'indigo' };
    case 'UNDER_REVIEW':
      return { label: 'Under Review', tone: 'warning' };
    case 'SUBMITTED':
      return { label: 'Submitted', tone: 'indigo' };
    case 'NEEDS_INFO':
      return { label: 'Needs Info', tone: 'warning' };
    case 'CONTESTED':
    case 'REJECTED':
    case 'REVOKED':
      return { label: status.charAt(0) + status.slice(1).toLowerCase(), tone: 'danger' };
    case 'EXPIRED':
    case 'WITHDRAWN':
      return { label: status.charAt(0) + status.slice(1).toLowerCase(), tone: 'neutral' };
    default:
      return { label: 'Draft', tone: 'neutral' };
  }
}

export function ClaimStatusBadge({ status }: { readonly status: string }): ReactElement {
  const mapped = mapClaimStatus(status);
  return <Badge variant={mapped.tone}>{mapped.label}</Badge>;
}

export function TriggerBadge({ trigger }: { readonly trigger: string }): ReactElement {
  return (
    <Badge variant={trigger === 'INCAPACITY' ? 'indigo' : 'warning'}>
      {trigger === 'INCAPACITY' ? 'Incapacity' : 'Death'}
    </Badge>
  );
}

export function UserStatusBadge({ status }: { readonly status: string }): ReactElement {
  switch (status) {
    case 'ACTIVE':
      return <Badge variant="success">Active</Badge>;
    case 'LOCKED':
    case 'DISABLED':
      return <Badge variant="danger">{status}</Badge>;
    default:
      return <Badge variant="warning">Pending Verification</Badge>;
  }
}

export function VerificationSignalBadge({ result }: { readonly result: string }): ReactElement {
  switch (result) {
    case 'PASS':
      return <Badge variant="success">Pass</Badge>;
    case 'FAIL':
      return <Badge variant="danger">Fail</Badge>;
    default:
      return <Badge variant="warning">Inconclusive</Badge>;
  }
}
