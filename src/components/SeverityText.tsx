import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';

export function SeverityText({ severity }: { severity: string }) {
  if (severity === 'Critical') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        Critical
      </span>
    );
  }
  if (severity === 'High') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        High
      </span>
    );
  }
  if (severity === 'Medium') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 whitespace-nowrap">
        <Info className="h-3.5 w-3.5 shrink-0" />
        Medium
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
      Low
    </span>
  );
}

export function HealthStatusText({ status }: { status: 'Normal' | 'Anomalous' | 'Insufficient Evidence' | string }) {
  if (status === 'Anomalous') {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 whitespace-nowrap">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        Anomalous
      </span>
    );
  }
  if (status === 'Normal') {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        Normal
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 whitespace-nowrap">
      <Info className="h-4 w-4 shrink-0" />
      Insufficient Evidence
    </span>
  );
}
