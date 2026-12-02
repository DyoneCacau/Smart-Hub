import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { HubPublicView, HubCaptureForm, HubBookingWizard } from '@/components/smart-hub';
import { useAuth } from '@/hooks/useAuth';
import { useClinic } from '@/hooks/useClinic';
import { usePreviewSmartHub, usePublicSmartHub } from '@/hooks/useSmartHub';
import { publicFormPath } from '@/hooks/useHubForms';
import {
  AnalyticsService,
  isReservedSlug,
  buildDestinationUrl,
  resolveClickAction,
  mergeCaptureConfig,
  HubService,
  normalizeSlug,
} from '@/services/smartHub';
import type { SmartHubButton } from '@/types/smartHub';
import NotFound from '@/pages/NotFound';

function HubUnavailable({ published }: { published: boolean }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted p-6">
      <div className="max-w-md text-center">
        <h1 className="mb-3 text-2xl font-semibold">Página não disponível</h1>
        <p className="mb-4 text-muted-foreground">
          {published
            ? 'Este endereço existe, mas a conta está sem acesso público.'
            : 'Este endereço não existe ou a página ainda não foi publicada.'}
        </p>
        <a href="/" className="text-primary underline">
          Voltar ao início
        </a>
      </div>
    </div>
  );
}

function usePublicSeo(opts: {
  title?: string | null;
  description?: string | null;
  image?: string | null;
  favicon?: string | null;
  url?: string;
  updatedAt?: string | null;
}) {
  useEffect(() => {
    const prevTitle = document.title;
    const title = opts.title || 'Smart Hub';
    document.title = title;

    const ensureMeta = (attr: 'name' | 'property', key: string, content: string) => {
      let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.content = content;
    };

    const ensureLink = (rel: string, href: string) => {
      let el = document.head.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
      if (!el) {
        el = document.createElement('link');
        el.rel = rel;
        document.head.appendChild(el);
      }
      el.href = href;
    };

    const description = opts.description || '';
    if (description) {
      ensureMeta('name', 'description', description);
      ensureMeta('property', 'og:description', description);
      ensureMeta('name', 'twitter:description', description);
    }

    ensureMeta('property', 'og:title', title);
    ensureMeta('property', 'og:type', 'website');
    ensureMeta('name', 'twitter:card', opts.image ? 'summary_large_image' : 'summary');
    ensureMeta('name', 'twitter:title', title);
    ensureMeta('name', 'robots', 'index,follow');

    if (opts.url) {
      ensureMeta('property', 'og:url', opts.url);
      ensureLink('canonical', opts.url);
    }

    if (opts.image) {
      const bust = opts.updatedAt ? `?v=${encodeURIComponent(opts.updatedAt)}` : '';
      const imageUrl = opts.image.includes('?') ? opts.image : `${opts.image}${bust}`;
      ensureMeta('property', 'og:image', imageUrl);
      ensureMeta('name', 'twitter:image', imageUrl);
    }

    if (opts.favicon) {
      ensureLink('icon', opts.favicon);
    }

    return () => {
      document.title = prevTitle;
    };
  }, [opts.title, opts.description, opts.image, opts.favicon, opts.url, opts.updatedAt]);
}

export default function PublicSmartHub() {
  const { slug } = useParams<{ slug: string }>();

  if (slug && isReservedSlug(slug)) {
    return <NotFound />;
  }

  return <PublicSmartHubContent slug={slug} />;
}

function PublicSmartHubContent({ slug }: { slug?: string }) {
  const { data, isLoading, error } = usePublicSmartHub(slug);
  const { user } = useAuth();
  const { clinicId } = useClinic();
  const navigate = useNavigate();
  const hub = data?.hub;
  const ownHubQuery = useQuery({
    queryKey: ['smart-hub', clinicId],
    queryFn: () => HubService.getByClinicId(clinicId!),
    enabled: !!user && !!clinicId && !isLoading && !hub,
  });
  const ownHub = ownHubQuery.data;
  const ownsThisSlug =
    !!ownHub && !!slug && normalizeSlug(ownHub.slug) === normalizeSlug(slug);
  const previewQuery = usePreviewSmartHub(ownsThisSlug ? ownHub.id : undefined);
  const [formOpen, setFormOpen] = useState(false);
  const [formButton, setFormButton] = useState<SmartHubButton | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingButton, setBookingButton] = useState<SmartHubButton | null>(null);

  const seoTitle = hub?.seo_title || hub?.title;
  const seoDescription = hub?.seo_description || hub?.description;
  const seoImage = hub?.banner_url || hub?.profile_url || hub?.logo_url;

  usePublicSeo({
    title: seoTitle,
    description: seoDescription,
    image: seoImage,
    favicon: hub?.favicon_url || hub?.logo_url || hub?.profile_url,
    url: typeof window !== 'undefined' ? window.location.href.split('?')[0] : undefined,
    updatedAt: hub?.updated_at,
  });

  useEffect(() => {
    if (!hub?.id) return;
    AnalyticsService.trackVisit(hub.id, {
      referrer: document.referrer || null,
      user_agent: navigator.userAgent,
      device_type: window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
    }).catch(() => {
      /* tracking best-effort */
    });
  }, [hub?.id]);

  const openForm = (button?: SmartHubButton | null) => {
    setFormButton(button || null);
    setFormOpen(true);
    if (hub?.id) {
      AnalyticsService.trackClick(hub.id, button?.id?.startsWith('hub-') ? null : button?.id || null, {
        target_url: 'form:open',
        button_title: button?.title || 'Formulário',
        button_type: 'form',
        visual_variant: button?.visual_variant || 'simple',
        device_type:
          window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
      }).catch(() => undefined);
    }
  };

  const openBooking = (button?: SmartHubButton | null) => {
    setBookingButton(button || null);
    setBookingOpen(true);
  };

  const handleButtonClick = async (button: SmartHubButton) => {
    const action = resolveClickAction(button.click_action, button.type);
    const customFormId = action === 'form' ? button.capture_config?.form_id : null;
    if (customFormId && hub?.slug) {
      if (hub.id && button.track_click !== false) {
        AnalyticsService.trackClick(hub.id, button.id?.startsWith('hub-') ? null : button.id, {
          target_url: `form:${customFormId}`,
          button_title: button.title,
          button_type: 'form',
          click_action: 'form',
          visual_variant: button.visual_variant || 'simple',
          device_type:
            window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
        }).catch(() => undefined);
      }
      navigate(`${publicFormPath(hub.slug, customFormId)}${window.location.search}`);
      return;
    }
    if (action === 'form') {
      openForm(button);
      return;
    }
    if (action === 'booking') {
      openBooking(button);
      return;
    }
    if (action === 'info') return;

    const capture = mergeCaptureConfig(hub?.capture_config);
    const destination =
      buildDestinationUrl(
        action === 'whatsapp'
          ? 'whatsapp'
          : action === 'email'
            ? 'email'
            : action === 'map'
              ? 'map'
              : button.type,
        button.url ||
          (action === 'whatsapp'
            ? button.capture_config?.whatsapp_phone ||
              capture.whatsapp_phone ||
              hub?.whatsapp_number
            : null),
        button.whatsapp_message ||
          button.capture_config?.whatsapp_message ||
          capture.whatsapp_message,
        button.capture_config?.email_subject
      ) || button.url;

    if (hub?.id && button.track_click !== false) {
      try {
        await AnalyticsService.trackClick(hub.id, button.id?.startsWith('hub-') ? null : button.id, {
          target_url: destination,
          device_type:
            window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
          button_title: button.title,
          button_type: button.type,
          click_action: action,
          visual_variant: button.visual_variant || 'simple',
          order_index: button.order_index ?? null,
          template_id: hub.template_id,
          style_preset: hub.style_preset,
        });
      } catch {
        /* ignore */
      }
    }

    if (destination) {
      const openInNew =
        button.capture_config?.open_in_new_tab !== undefined
          ? Boolean(button.capture_config.open_in_new_tab)
          : !(action === 'phone' || action === 'email' || button.type === 'internal');
      window.open(destination, openInNew ? '_blank' : '_self', 'noopener,noreferrer');
    }
  };

  if (isLoading || (ownsThisSlug && previewQuery.isLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
      </div>
    );
  }

  const previewPayload = ownsThisSlug ? previewQuery.data : null;
  if ((!data || !hub) && previewPayload?.hub) {
    return (
      <>
        <div className="border-b bg-amber-50 px-4 py-3 text-center text-sm text-amber-950">
          {ownHub?.status === 'published'
            ? 'Esta conta está sem acesso público. A página abaixo só aparece para você.'
            : 'Esta página ainda não foi publicada. O link público só funciona depois de publicar no Smart Hub. Abaixo está a prévia, visível só para você.'}{' '}
          <Link to="/smart-hub/dashboard" className="font-medium underline">
            Abrir o Smart Hub
          </Link>
        </div>
        <HubPublicView
          payload={previewPayload}
          preview
          onButtonClick={handleButtonClick}
          onOpenCaptureForm={openForm}
        />
        <HubCaptureForm hub={previewPayload.hub} button={formButton} open={formOpen} onOpenChange={setFormOpen} />
        <HubBookingWizard
          hub={previewPayload.hub}
          button={bookingButton}
          open={bookingOpen}
          onOpenChange={setBookingOpen}
        />
      </>
    );
  }

  if (error || !data || !hub) {
    return <HubUnavailable published={ownsThisSlug && ownHub?.status === 'published'} />;
  }

  return (
    <>
      <HubPublicView
        payload={data}
        onButtonClick={handleButtonClick}
        onOpenCaptureForm={openForm}
      />
      <HubCaptureForm
        hub={hub}
        button={formButton}
        open={formOpen}
        onOpenChange={setFormOpen}
      />
      <HubBookingWizard
        hub={hub}
        button={bookingButton}
        open={bookingOpen}
        onOpenChange={setBookingOpen}
      />
    </>
  );
}
