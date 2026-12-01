import { Check } from 'lucide-react';
import { HEALTH_SEGMENTS, type HealthSegmentId } from '@/lib/healthSegments';
import { cn } from '@/lib/utils';

export function SegmentPicker({
  value,
  onChange,
}: {
  value: HealthSegmentId;
  onChange: (id: HealthSegmentId) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {HEALTH_SEGMENTS.map((item) => {
        const Icon = item.icon;
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(item.id)}
            className={cn(
              'relative flex items-start gap-3 rounded-lg border p-3 text-left transition',
              selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:border-primary/50 hover:bg-muted/50',
            )}
          >
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                selected ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0 pr-4">
              <p className="text-sm font-medium">{item.label}</p>
              <p className="text-xs text-muted-foreground">{item.description}</p>
            </div>
            {selected ? <Check className="absolute right-2 top-2 h-4 w-4 text-primary" /> : null}
          </button>
        );
      })}
    </div>
  );
}
