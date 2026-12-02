import { memo, type MouseEvent } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SmartHubButton } from '@/types/smartHub';
import { buildDestinationUrl } from '@/services/smartHub/buttonDestinations';
import { resolveDisplayTextColor } from '@/services/smartHub/imageUtils';
import { resolveButtonIconComponent } from './buttonIconOptions';
import { accentFromBackground, decodeFlagColors } from '@/lib/buttonFlagStyle';

interface HubButtonProps {
  button: SmartHubButton;
  onClick?: (button: SmartHubButton) => void;
  className?: string;
  defaultBg?: string;
  defaultFg?: string;
  radiusClass?: string;
  /** `font-family` do título e do subtítulo do botão. */
  fontFamily?: string;
  /** Quando true (padrão), corrige contraste só na tela se a combinação salva for ilegível. */
  autoFixContrast?: boolean;
}

function TypeIcon({ type, className }: { type: string; className?: string }) {
  const Icon = resolveButtonIconComponent(type);
  return <Icon className={cn('h-5 w-5 shrink-0', className)} />;
}

export const HubButton = memo(function HubButton({
  button,
  onClick,
  className,
  defaultBg,
  defaultFg,
  radiusClass = 'rounded-xl',
  fontFamily,
  autoFixContrast = true,
}: HubButtonProps) {
  const decodedFlag = decodeFlagColors(button.background_color);
  const bg = decodedFlag?.background || button.background_color || defaultBg || undefined;
  const rawFg = button.text_color || defaultFg || undefined;
  const color =
    autoFixContrast && bg
      ? resolveDisplayTextColor(bg, rawFg, {
          bg: defaultBg || '#0F766E',
          fg: defaultFg || '#FFFFFF',
        })
      : rawFg;
  const href =
    buildDestinationUrl(
      button.type,
      button.url,
      button.whatsapp_message,
      button.capture_config?.email_subject
    ) || '#';
  const variant = button.visual_variant || 'simple';
  const imageAlt = button.image_alt || button.title;
  const openInNewTabPref = button.capture_config?.open_in_new_tab;
  const openInNewTab =
    openInNewTabPref !== undefined
      ? openInNewTabPref
      : button.type !== 'internal' && button.type !== 'phone' && button.type !== 'email';

  const opensInPage = button.click_action === 'booking' || button.click_action === 'form';
  const trailingIcon = opensInPage ? (
    <ChevronRight className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
  ) : (
    <ExternalLink className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
  );

  const handleClick = (e: MouseEvent) => {
    if (onClick) {
      e.preventDefault();
      onClick(button);
    }
  };

  if (variant === 'flag' || decodedFlag) {
    const flagBg = decodedFlag?.background || bg || '#111827';
    const flagAccent = decodedFlag?.accent || accentFromBackground(flagBg);
    return (
      <a
        href={href}
        target={openInNewTab ? '_blank' : undefined}
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={button.title}
        className={cn(
          'relative flex w-full items-center gap-3 overflow-hidden rounded-2xl px-3 py-2.5 text-left shadow-md transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 min-h-[76px]',
          className,
        )}
        style={{ backgroundColor: flagBg, color, fontFamily }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute -right-2 top-0 h-[150%] w-28"
          style={{ background: flagAccent, clipPath: 'ellipse(58% 72% at 82% 18%)' }}
        />
        <span className="relative z-10 flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white shadow-sm ring-2 ring-white">
          {button.image ? (
            <img src={button.image} alt={imageAlt} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <span className="text-slate-700">
              <TypeIcon type={button.icon || button.type} />
            </span>
          )}
        </span>
        <div className="relative z-10 min-w-0 flex-1">
          <div className="truncate text-base font-bold leading-tight">{button.title}</div>
          {button.subtitle ? <div className="truncate text-sm opacity-80">{button.subtitle}</div> : null}
        </div>
        <ChevronRight className="relative z-10 h-5 w-5 shrink-0 opacity-90" aria-hidden />
      </a>
    );
  }

  if (variant === 'info' || button.type === 'info') {
    return (
      <div
        className={cn(
          'w-full border px-4 py-3 text-left shadow-sm',
          radiusClass,
          className
        )}
        style={{ backgroundColor: bg, color, fontFamily }}
      >
        <div className="font-semibold">{button.title}</div>
        {button.subtitle && <div className="mt-1 text-sm opacity-80">{button.subtitle}</div>}
      </div>
    );
  }

  if (variant === 'horizontal_card' || variant === 'image_card') {
    return (
      <a
        href={href}
        target={openInNewTab ? '_blank' : undefined}
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={button.title}
        className={cn(
          'flex w-full items-stretch overflow-hidden border text-left shadow-sm transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 min-h-[44px]',
          radiusClass,
          className
        )}
        style={{ backgroundColor: bg || '#fff', color, fontFamily }}
      >
        {button.image ? (
          <img
            src={button.image}
            alt={imageAlt}
            className="h-20 w-20 shrink-0 object-cover sm:h-24 sm:w-24"
            loading="lazy"
          />
        ) : (
          <div className="flex h-20 w-20 shrink-0 items-center justify-center bg-muted sm:h-24 sm:w-24">
            <TypeIcon type={button.icon || button.type} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate font-semibold">{button.title}</div>
            {button.subtitle && (
              <div className="truncate text-sm opacity-80">{button.subtitle}</div>
            )}
          </div>
          {trailingIcon}
        </div>
      </a>
    );
  }

  if (variant === 'icon_card' || variant === 'featured_card' || variant === 'list_item') {
    return (
      <a
        href={href}
        target={openInNewTab ? '_blank' : undefined}
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={button.title}
        className={cn(
          'flex w-full items-center gap-3 border px-4 py-3 text-left shadow-sm transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 min-h-[44px]',
          variant === 'featured_card' && 'ring-2 ring-primary/30',
          radiusClass,
          className
        )}
        style={{ backgroundColor: bg, color, fontFamily }}
      >
        {button.image ? (
          <img
            src={button.image}
            alt={imageAlt}
            className="h-10 w-10 rounded-lg object-cover"
            loading="lazy"
          />
        ) : (
          <TypeIcon type={button.icon || button.type} />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{button.title}</div>
          {button.subtitle && (
            <div className="truncate text-sm opacity-80">{button.subtitle}</div>
          )}
        </div>
        {trailingIcon}
      </a>
    );
  }

  return (
    <a
      href={href}
      target={openInNewTab ? '_blank' : undefined}
      rel="noopener noreferrer"
      onClick={handleClick}
      aria-label={button.title}
      className={cn(
        'flex w-full items-center justify-between gap-3 border px-4 py-3 text-left shadow-sm transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 min-h-[44px]',
        radiusClass,
        className
      )}
      style={{ backgroundColor: bg, color, fontFamily }}
    >
      <div className="flex min-w-0 items-center gap-3">
        {(button.icon || button.image) &&
          (button.image ? (
            <img
              src={button.image}
              alt={imageAlt}
              className="h-8 w-8 rounded-full object-cover"
              loading="lazy"
            />
          ) : (
            <TypeIcon type={button.icon || button.type} />
          ))}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{button.title}</div>
          {button.subtitle && (
            <div className="truncate text-sm opacity-80">{button.subtitle}</div>
          )}
        </div>
      </div>
      {trailingIcon}
    </a>
  );
});
