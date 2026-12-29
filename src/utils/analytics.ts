type EventParams = Record<string, unknown>;

const QR_MEASUREMENT_ID = 'G-2S8WCS3WBQ';
const QR_CONTAINER_ID = 'GTM-WFZ3C238';

let initialized = false;
let measurementId = '';

function isDevelopmentHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.local');
}

function resolveMeasurementId(): string {
  if (typeof window === 'undefined') return '';
  if (isDevelopmentHost(window.location.hostname)) return '';
  return import.meta.env.VITE_GA_MEASUREMENT_ID || QR_MEASUREMENT_ID;
}

function resolveContainerId(destination: string): string {
  const configured = (import.meta.env.VITE_GTM_CONTAINER_ID || '').trim();
  return configured || (destination === QR_MEASUREMENT_ID ? QR_CONTAINER_ID : '');
}

export function initAnalytics(): void {
  if (initialized || typeof window === 'undefined') return;
  measurementId = resolveMeasurementId();
  if (!measurementId) return;
  const containerId = resolveContainerId(measurementId);
  // A malformed explicit container must not silently send events to another tag.
  if (containerId && !/^GTM-[A-Z0-9]+$/.test(containerId)) return;
  initialized = true;

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () {
    window.dataLayer.push(arguments);
  };

  // Queue before loading the async script. The QR tag was upgraded to GTM,
  // whose existing Initialization - All Pages Google Analytics tag configures
  // the destination and page view. Do not also issue config for it.
  window.gtag('js', new Date());
  if (containerId) {
    window.gtag('set', { anonymize_ip: true });
  } else {
    // Preserve the previous behavior for explicitly configured legacy streams.
    window.gtag('config', measurementId, {
      anonymize_ip: true,
      send_page_view: true,
    });
  }

  const script = document.createElement('script');
  script.async = true;
  script.src = containerId
    ? `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`
    : `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
}

export function trackEvent(name: string, params: EventParams = {}): void {
  if (typeof window === 'undefined') return;
  if (!initialized) initAnalytics();
  if (!initialized || !measurementId) return;
  window.gtag?.('event', name, params);
}

export function trackPurchase(params: {
  transactionId: string;
  value: number;
  plan: string;
  currency?: string;
}): void {
  trackEvent('purchase', {
    transaction_id: params.transactionId,
    value: params.value,
    currency: params.currency || 'VND',
    items: [{
      item_id: `pro_${params.plan}`,
      item_name: `QR Tools Pro ${params.plan}`,
      price: params.value,
      quantity: 1,
    }],
  });
}
