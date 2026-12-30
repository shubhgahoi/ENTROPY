import type { TicketPriority, TicketStatus } from '../types.ts';

export function isResolvedStatus(status: TicketStatus): boolean {
  return status === 'Resolved' || status === 'RESOLVED' || status === 'AI_AUTO_CLOSED';
}

export function isDisputedStatus(status: TicketStatus): boolean {
  return status === 'Disputed' || status === 'DISPUTED_REOPENED';
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const absMins = Math.round(Math.abs(diffMs) / 60_000);
  if (absMins < 1) return 'Just now';
  if (absMins < 60) return diffMs >= 0 ? `${absMins}m ago` : `in ${absMins}m`;
  const hrs = Math.round((absMins / 60) * 10) / 10;
  if (hrs < 48) return diffMs >= 0 ? `${hrs}h ago` : `in ${hrs}h`;
  const days = Math.round(hrs / 24);
  return diffMs >= 0 ? `${days}d ago` : `in ${days}d`;
}

export function formatClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function getSlaRemainingInfo(slaDeadline: string, status: TicketStatus): {
  breached: boolean;
  label: string;
  hoursDelta: number;
} {
  if (isResolvedStatus(status)) {
    return { breached: false, label: 'SLA Met', hoursDelta: 0 };
  }
  const diffMs = new Date(slaDeadline).getTime() - Date.now();
  const hoursDelta = Math.round((diffMs / 3600_000) * 10) / 10;
  if (diffMs < 0) {
    return {
      breached: true,
      label: `Overdue ${Math.abs(hoursDelta)}h`,
      hoursDelta,
    };
  }
  return {
    breached: false,
    label: `${hoursDelta}h left`,
    hoursDelta,
  };
}

export function getStatusTextStyle(status: TicketStatus): string {
  switch (status) {
    case 'Resolved':
    case 'RESOLVED':
    case 'AI_AUTO_CLOSED':
      return 'text-[#2E6F4E] dark:text-[#34D399]';
    case 'Escalated':
    case 'DISPUTED_REOPENED':
      return 'text-[#B4532A] dark:text-[#FCA5A5]';
    case 'Human Review':
    case 'Disputed':
      return 'text-[#6D3B8E] dark:text-[#FFB700]';
    case 'In Progress':
      return 'text-[#A16207] dark:text-[#FF9933]';
    default:
      return 'text-[#2563EB] dark:text-[#60A5FA]';
  }
}

export function getPriorityTextStyle(priority: TicketPriority): string {
  switch (priority) {
    case 'Critical':
      return 'text-[#B91C1C] dark:text-[#FCA5A5] font-semibold';
    case 'High':
      return 'text-[#B4532A] dark:text-[#FF9933] font-semibold';
    case 'Medium':
      return 'text-[#2E6F4E] dark:text-[#34D399] font-medium';
    case 'Low':
      return 'text-[#4B5563] dark:text-[#A1A1AA] font-normal';
  }
}
