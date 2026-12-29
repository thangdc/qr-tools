/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useTransition } from 'react';
import QRCode from 'qrcode';
import {
  QRType,
  QRFormData,
  QRDesignOptions,
  QRHistoryItem,
  BulkQRItem,
  DecodedQRData,
  QRTemplate,
  QROutputSettings,
  DEFAULT_QR_OUTPUT_SETTINGS,
} from './types/qr';
import { PREDEFINED_TEMPLATES } from './utils/defaultTemplates';
import { Header } from './components/Header';
import { QrTypeSelector } from './components/QrTypeSelector';
import { UrlForm } from './components/forms/UrlForm';
import { TextForm } from './components/forms/TextForm';
import { ContactForm } from './components/forms/ContactForm';
import { WifiForm } from './components/forms/WifiForm';
import { EmailForm } from './components/forms/EmailForm';
import { PhoneForm } from './components/forms/PhoneForm';
import { SmsForm } from './components/forms/SmsForm';
import { LocationForm } from './components/forms/LocationForm';
import { PaymentForm } from './components/forms/PaymentForm';
import { EventForm } from './components/forms/EventForm';
import { CustomizePanel } from './components/CustomizePanel';
import { QRPreview } from './components/QRPreview';
import { HistoryView } from './components/HistoryView';
import { ScannerView } from './components/ScannerView';
import { WorkflowHub } from './components/WorkflowHub';
import { InlineWorkflowConfiguration } from './components/InlineWorkflowConfiguration';
import { CheckinView } from './components/CheckinView';
import { BulkPrintWorkflow } from './components/BulkPrintWorkflow';
import { AssetWorkflow } from './components/AssetWorkflow';
import { InventoryWorkflow } from './components/InventoryWorkflow';
import { RoomWorkflow } from './components/RoomWorkflow';
import { PaymentWorkflow } from './components/PaymentWorkflow';
import { EquipmentMaintenanceWorkflow } from './components/EquipmentMaintenanceWorkflow';
import { BatchCardPrintModal, BatchPrintItem } from './components/BatchCardPrintModal';
import { TemplateEditorModal } from './components/TemplateEditorModal';
import { PrintHandoffModal } from './components/PrintHandoffModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { PrivacyModal } from './components/PrivacyModal';
import { ProModal } from './components/ProModal';
import { generatePayload, getQRSummary } from './utils/qrPayload';
import { renderTemplatedQR } from './utils/templateRenderer';
import { useLanguage } from './i18n';
import { initAnalytics, trackEvent } from './utils/analytics';
import { cancelProOrder, getDeviceId, validateProLicense, type ProPlan } from './services/revenueService';

const INITIAL_FORM_DATA: QRFormData = {
  url: { url: 'https://example.com' },
  text: { text: '' },
  contact: {
    firstName: 'Minh',
    lastName: 'Nguyen',
    phone: '+84 901 234 567',
    email: 'minh.nguyen@company.vn',
    organization: 'Acme Vietnam Tech',
    address: 'District 1, Ho Chi Minh City',
    website: 'https://company.vn',
  },
  wifi: {
    ssid: 'Highlands_Guest',
    password: 'highlandscoffee',
    security: 'WPA',
    hidden: false,
  },
  email: {
    email: 'contact@service.vn',
    subject: 'Feedback & Support',
    message: 'Xin chào, tôi cần hỗ trợ về dịch vụ...',
  },
  phone: { phone: '+84 901 234 567' },
  sms: {
    phone: '+84 901 234 567',
    message: 'Xin chào, tôi quan tâm đến sản phẩm của bạn.',
  },
  location: {
    latitude: '10.795123',
    longitude: '106.721915',
    locationName: 'Landmark 81, TP. Hồ Chí Minh',
  },
  payment: {
    bankBin: '970436', // Vietcombank
    bankName: 'Vietcombank',
    accountNumber: '1029384756',
    accountName: 'NGUYEN VAN A',
    amount: '100000',
    description: 'Thanh toan don hang',
  },
  event: {
    title: 'Grand Opening & Coffee Tasting',
    location: '72 Lê Thánh Tôn, Bến Nghé, Quận 1, TP.HCM',
    startDate: '2026-10-01T09:00',
    endDate: '2026-10-01T12:00',
    description: 'Tiệc khai trương trải nghiệm cà phê đặc sản & ưu đãi 30%',
    allDay: false,
  },
};

const INITIAL_HISTORY: QRHistoryItem[] = [
  {
    id: 'hist-1',
    type: 'payment',
    title: 'Vietcombank · 1029384756',
    subtitle: 'NGUYEN VAN A · 100.000 ₫',
    data: {
      bankBin: '970436',
      bankName: 'Vietcombank',
      accountNumber: '1029384756',
      accountName: 'NGUYEN VAN A',
      amount: '100000',
      description: 'Thanh toan don hang',
    },
    design: PREDEFINED_TEMPLATES[0].design,
    rawPayload:
      '00020101021238540010A00000072701240006970436011010293847560208QRIBFTTA530370454061000005802VN5913NGUYEN VAN A6002VN62220818THANH TOAN DON HANG63044991',
    createdAt: Date.now() - 3600000,
  },
  {
    id: 'hist-2',
    type: 'wifi',
    title: 'WiFi: Highlands_Guest',
    subtitle: 'WPA bảo mật',
    data: {
      ssid: 'Highlands_Guest',
      password: 'highlandscoffee',
      security: 'WPA',
      hidden: false,
    },
    design: PREDEFINED_TEMPLATES[0].design,
    rawPayload: 'WIFI:T:WPA;S:Highlands_Guest;P:highlandscoffee;H:false;;',
    createdAt: Date.now() - 86400000,
  },
  {
    id: 'hist-3',
    type: 'url',
    title: 'example.com',
    subtitle: 'Trang web trực tuyến',
    data: { url: 'https://example.com' },
    design: PREDEFINED_TEMPLATES[0].design,
    rawPayload: 'https://example.com',
    createdAt: Date.now() - 172800000,
  },
];

const QR_TYPE_LIST: QRType[] = [
  'url',
  'payment',
  'wifi',
  'contact',
  'text',
  'email',
  'phone',
  'sms',
  'location',
];

const DEEP_LINK_TYPES: Partial<Record<QRType, true>> = {
  url: true, payment: true, wifi: true, contact: true, text: true,
  email: true, phone: true, sms: true, location: true, event: true,
};

function getDeepLinkConfig(): { view: 'generator' | 'scanner' | 'history' | 'workflows' | 'checkin' | 'bulk-print' | 'assets' | 'inventory' | 'rooms' | 'payment' | 'equipment-maintenance' | 'workflow-config'; type?: QRType; source?: string; proPlan?: ProPlan } {
  if (typeof window === 'undefined') return { view: 'generator' };
  const params = new URLSearchParams(window.location.search);
  const requestedType = params.get('type') as QRType | null;
  const viewParam = params.get('view');
  const proParam = params.get('pro');
  return {
    view: viewParam === 'history' || viewParam === 'scanner' || viewParam === 'workflows' || viewParam === 'checkin' || viewParam === 'bulk-print' || viewParam === 'assets' || viewParam === 'inventory' || viewParam === 'rooms' || viewParam === 'payment' || viewParam === 'equipment-maintenance' || viewParam === 'workflow-config' ? viewParam : 'generator',
    type: requestedType && DEEP_LINK_TYPES[requestedType] ? requestedType : undefined,
    source: params.get('source') || undefined,
    proPlan: proParam === 'monthly' || proParam === 'yearly' ? proParam : undefined,
  };
}

export default function App() {
  const { t, tx } = useLanguage();

  const deepLink = useMemo(getDeepLinkConfig, []);
  useEffect(() => {
    initAnalytics();
    if (deepLink.source) {
      trackEvent('landing_cta_opened', {
        source: deepLink.source,
        destination: deepLink.view === 'history' ? 'history' : deepLink.view === 'scanner' ? 'scanner' : deepLink.view === 'workflows' ? 'workflows' : deepLink.view === 'checkin' ? 'checkin' : deepLink.view === 'bulk-print' ? 'bulk-print' : deepLink.type || 'url',
      });
    }
  }, [deepLink]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const payment = params.get('payment');
    const order = params.get('order');
    if (payment !== 'cancel' || !order) return;
    void cancelProOrder(order).then((result) => {
      if (result.success && result.status === 'cancelled') trackEvent('pro_payment_cancelled', { order_code: order });
    }).catch(() => {
      // The original checkout tab will detect the final order state via polling.
    }).finally(() => {
      params.delete('payment');
      params.delete('order');
      const query = params.toString();
      const cleanUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
      window.history.replaceState(null, '', cleanUrl);
    });
  }, []);

  const [activeView, setActiveView] = useState<'generator' | 'scanner' | 'history' | 'workflows' | 'checkin' | 'bulk-print' | 'assets' | 'inventory' | 'rooms' | 'payment' | 'equipment-maintenance' | 'workflow-config'>(deepLink.view);
  const [selectedType, setSelectedType] = useState<QRType>(deepLink.type || 'url');

  useEffect(() => {
    if (activeView === 'history') trackEvent('history_opened');
  }, [activeView]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('view', activeView);
    if (activeView === 'generator') {
      url.searchParams.set('type', selectedType);
    } else {
      url.searchParams.delete('type');
    }
    window.history.replaceState(null, '', url.toString());
  }, [activeView, selectedType]);
  const [formData, setFormData] = useState<QRFormData>(INITIAL_FORM_DATA);

  const [outputSettings, setOutputSettings] = useState<QROutputSettings>(() => {
    try {
      const stored = localStorage.getItem('qr_tools_output_settings');
      if (stored) return { ...DEFAULT_QR_OUTPUT_SETTINGS, ...JSON.parse(stored) };
    } catch {}
    return DEFAULT_QR_OUTPUT_SETTINGS;
  });

  // Templates Management State
  const [templates, setTemplates] = useState<QRTemplate[]>(() => {
    try {
      const stored = localStorage.getItem('qr_tools_templates');
      if (stored) return JSON.parse(stored);
    } catch {}
    return PREDEFINED_TEMPLATES;
  });

  const defaultTemplate = useMemo(() => {
    return templates.find((t) => t.isDefault) || templates[0];
  }, [templates]);

  const [activeTemplateId, setActiveTemplateId] = useState<string>(() => {
    return defaultTemplate.id;
  });

  const [historyDesignOverride, setHistoryDesignOverride] = useState<QRDesignOptions | null>(null);

  const activeTemplate = useMemo(() => {
    const template = templates.find((t) => t.id === activeTemplateId) || defaultTemplate;
    return historyDesignOverride
      ? { ...template, design: historyDesignOverride, frameStyle: historyDesignOverride.frameStyle, frameText: historyDesignOverride.frameText }
      : template;
  }, [templates, activeTemplateId, defaultTemplate, historyDesignOverride]);

  // History State
  const [history, setHistory] = useState<QRHistoryItem[]>(() => {
    try {
      const stored = localStorage.getItem('qr_tools_history');
      return stored ? JSON.parse(stored) : INITIAL_HISTORY;
    } catch {
      return INITIAL_HISTORY;
    }
  });

  // Pro access is never restored from localStorage alone. The server is the source of truth.
  const [isPro, setIsPro] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;

    const restoreProAccess = async () => {
      try {
        const cachedPro = localStorage.getItem('qr_tools_pro') === 'true';
        if (!cachedPro) return;

        const savedEmail = localStorage.getItem('qr_tools_license_email');
        const activationToken = localStorage.getItem('qr_tools_activation_token');
        if (!savedEmail || !activationToken) {
          localStorage.removeItem('qr_tools_pro');
          localStorage.removeItem('qr_tools_pro_expires_at');
          return;
        }

        const result = await validateProLicense(savedEmail, getDeviceId(), activationToken);
        if (cancelled) return;

        if (result.success && result.expiresAt && new Date(result.expiresAt).getTime() > Date.now()) {
          localStorage.setItem('qr_tools_pro_expires_at', result.expiresAt);
          setIsPro(true);
          return;
        }

        localStorage.removeItem('qr_tools_pro');
        localStorage.removeItem('qr_tools_pro_expires_at');
        setIsPro(false);
      } catch (error) {
        // Fail closed: a cached entitlement must not grant Pro when the server cannot verify it.
        if (cancelled) return;
        localStorage.removeItem('qr_tools_pro');
        localStorage.removeItem('qr_tools_pro_expires_at');
        setIsPro(false);
        console.warn('Unable to validate the saved QR Tools Pro license.', error);
      }
    };

    void restoreProAccess();
    return () => { cancelled = true; };
  }, []);

  // Modals state
  const [isProModalOpen, setIsProModalOpen] = useState(false);
  const [proInitialPlan, setProInitialPlan] = useState<ProPlan>(deepLink.proPlan || 'monthly');
  const proDeepLinkHandledRef = useRef(false);
  const customizeTrackedRef = useRef(false);

  const [isMetricModalOpen, setIsMetricModalOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [isTemplatesModalOpen, setIsTemplatesModalOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Multi-card & Batch Print modal state
  const [batchPrintState, setBatchPrintState] = useState<{
    isOpen: boolean;
    items: BatchPrintItem[];
  }>({
    isOpen: false,
    items: [],
  });

  // Sync output settings to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('qr_tools_output_settings', JSON.stringify(outputSettings));
    } catch (e) {
      console.error(e);
    }
  }, [outputSettings]);

  // Sync templates to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('qr_tools_templates', JSON.stringify(templates));
    } catch (e) {
      console.error(e);
    }
  }, [templates]);

  // Sync history to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('qr_tools_history', JSON.stringify(history));
    } catch (e) {
      console.error(e);
    }
  }, [history]);

  // Set default template
  const handleSetDefaultTemplate = (templateId: string) => {
    setTemplates((prev) =>
      prev.map((t) => ({
        ...t,
        isDefault: t.id === templateId,
      }))
    );
    setHistoryDesignOverride(null);
    setActiveTemplateId(templateId);
  };

  // Save new or edited template
  const handleSaveTemplate = (saved: QRTemplate) => {
    trackEvent('template_saved', { template_id: saved.id });
    setTemplates((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      if (exists) {
        return prev.map((t) => (t.id === saved.id ? saved : t));
      }
      return [...prev, saved];
    });
    setActiveTemplateId(saved.id);
  };

  // Delete custom template
  const handleDeleteTemplate = (templateId: string) => {
    setTemplates((prev) => prev.filter((t) => t.id !== templateId));
    if (activeTemplateId === templateId) {
      setActiveTemplateId(defaultTemplate.id);
    }
  };

  // Update design of active template directly from CustomizePanel
  const handleUpdateDesign = (design: QRDesignOptions) => {
    if (!customizeTrackedRef.current) {
      trackEvent('customize_used', { qr_type: selectedType });
      customizeTrackedRef.current = true;
    }
    setHistoryDesignOverride(null);
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === activeTemplateId
          ? {
              ...t,
              design,
              frameStyle: design.frameStyle,
              frameText: design.frameText,
            }
          : t
      )
    );
  };

  // Sync Pro status to localStorage
  const handleTogglePro = (status: boolean) => {
    setIsPro(status);
    try {
      localStorage.setItem('qr_tools_pro', status ? 'true' : 'false');
    } catch (e) {
      console.error(e);
    }
  };

  // Compute live payload string
  const currentPayload = useMemo(() => {
    return generatePayload(selectedType, formData[selectedType]);
  }, [selectedType, formData]);

  // Compute title & subtitle summary
  const summary = useMemo(() => {
    return getQRSummary(selectedType, formData[selectedType]);
  }, [selectedType, formData]);

  // Extra template details for rich card layouts
  const extraTemplateInfo = useMemo(() => {
    return {
      wifiSsid: formData.wifi.ssid,
      wifiPass: formData.wifi.password,
      bankName: formData.payment.bankName,
      accountNumber: formData.payment.accountNumber,
      accountName: formData.payment.accountName,
      amount: formData.payment.amount,
    };
  }, [formData]);

  // Update specific form data with debouncing
  const updateFormData = (type: QRType, data: any) => {
    startTransition(() => {
      setFormData((prev) => ({
        ...prev,
        [type]: data,
      }));
    });
  };

  // Restore history item to editor
  const handleRestoreHistory = (item: QRHistoryItem) => {
    trackEvent('history_item_restored', { qr_type: item.type });
    setSelectedType(item.type);
    setFormData((prev) => ({
      ...prev,
      [item.type]: item.data,
    }));
    setHistoryDesignOverride(item.design || null);
    if (item.templateId) {
      setActiveTemplateId(item.templateId);
    }
    setActiveView('generator');
  };

  // Load from scanner into editor
  const handleLoadFromScanner = (decoded: DecodedQRData) => {
    trackEvent('scanner_used', { qr_type: decoded.type });
    setSelectedType(decoded.type);
    setFormData((prev) => ({
      ...prev,
      [decoded.type]: {
        ...prev[decoded.type],
        ...decoded.parsedData,
      },
    }));
    setActiveView('generator');
  };

  const openProModal = (source?: string) => {
    trackEvent('pro_view', {
      source: source || activeView,
      view: activeView,
    });
    setIsProModalOpen(true);
  };

  useEffect(() => {
    if (proDeepLinkHandledRef.current || !deepLink.proPlan) return;
    proDeepLinkHandledRef.current = true;
    setProInitialPlan(deepLink.proPlan);
    openProModal(deepLink.source || 'landing_pro');
  }, [deepLink.proPlan, deepLink.source, openProModal]);

  // Save current QR code to history
  const handleSaveToHistory = () => {
    if (!currentPayload) return false;

    const designKey = JSON.stringify(activeTemplate.design);
    const alreadySaved = history.some(
      (item) =>
        item.type === selectedType &&
        item.rawPayload === currentPayload &&
        JSON.stringify(item.design) === designKey
    );

    if (alreadySaved) return false;

    const newItem: QRHistoryItem = {
      id: `hist-${Date.now()}`,
      type: selectedType,
      title: summary.title,
      subtitle: summary.subtitle,
      data: formData[selectedType],
      design: { ...activeTemplate.design },
      templateId: activeTemplateId,
      rawPayload: currentPayload,
      createdAt: Date.now(),
    };

    setHistory((prev) => [newItem, ...prev]);
    trackEvent('qr_saved', { qr_type: selectedType });
    return true;
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => prev.filter((i) => i.id !== id));
  };

  const handleClearHistory = () => {
    if (confirm('Are you sure you want to clear your generation history?')) {
      setHistory([]);
    }
  };

  // Import multiple QR codes directly into History.
  const handleImportToHistory = (items: BulkQRItem[]) => {
    const now = Date.now();
    const imported: QRHistoryItem[] = items.flatMap((item, index) => {
      const type = item.type;
      const data = item.data as QRFormData[QRType];
      const rawPayload = generatePayload(type, data);
      if (!rawPayload) return [];

      const summary = getQRSummary(type, data);
      return [{
        id: `hist-import-${now}-${index}`,
        type,
        title: item.label || summary.title,
        subtitle: summary.subtitle,
        data,
        design: { ...activeTemplate.design },
        templateId: activeTemplateId,
        rawPayload,
        createdAt: now + index,
      }];
    });

    setHistory((prev) => {
      const seen = new Set(prev.map((item) => `${item.type}::${item.rawPayload}`));
      const unique: QRHistoryItem[] = [];

      for (const item of imported) {
        const key = `${item.type}::${item.rawPayload}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(item);
      }

      return [...unique, ...prev];
    });
    trackEvent('qr_imported_to_history', { count: imported.length });
  };

  const handlePrintSingle = () => {
    if (!currentPayload) return;
    if (!isPro) {
      trackEvent('pro_feature_clicked', { feature: 'print', source: 'generator', is_pro: false });
      openProModal('generator_print');
      return;
    }
    trackEvent('qr_print_started', { qr_type: selectedType, is_pro: true, source: 'generator' });
    setBatchPrintState({
      isOpen: true,
      items: [
        {
          label: summary.title,
          payload: currentPayload,
          type: selectedType,
          subtitle: summary.subtitle,
          ...extraTemplateInfo,
        },
      ],
    });
  };

  const handleOpenMetricHandoff = () => {
    setIsMetricModalOpen(true);
  };

  const handleBatchPrintFromHistory = (items: QRHistoryItem[]) => {
    if (!isPro) {
      trackEvent('pro_feature_clicked', { feature: 'print', source: 'history', is_pro: false });
      openProModal('history_print');
      return;
    }
    trackEvent('qr_print_started', { qr_type: items[0]?.type || 'mixed', count: items.length, is_pro: true, source: 'history' });
    setBatchPrintState({
      isOpen: true,
      items: items.map((item) => ({
        id: item.id,
        label: item.title,
        payload: item.rawPayload,
        type: item.type,
        subtitle: item.subtitle,
        accountName: item.type === 'payment' ? (item.data as any).accountName : undefined,
        accountNumber: item.type === 'payment' ? (item.data as any).accountNumber : undefined,
        bankName: item.type === 'payment' ? (item.data as any).bankName : undefined,
      })),
    });
  };

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      const isInput = activeTag === 'input' || activeTag === 'textarea';

      // '?' key to toggle shortcuts modal
      if (e.key === '?' && !isInput) {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        return;
      }

      // Cmd/Ctrl + S -> Download PNG
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !e.shiftKey) {
        e.preventDefault();
        if (currentPayload) {
          if (outputSettings.imageSize >= 2048 && !isPro) {
            openProModal('single_download_2048');
            return;
          }
          const offscreen = document.createElement('canvas');
          await renderTemplatedQR(
            offscreen,
            currentPayload,
            activeTemplate,
            {
              label: summary.title,
              subtitle: summary.subtitle,
              type: selectedType,
              ...extraTemplateInfo,
            },
            outputSettings.imageSize
          );
          const url = offscreen.toDataURL('image/png');
          trackEvent('qr_downloaded', {
            qr_type: selectedType,
            format: 'png',
            resolution: outputSettings.imageSize,
            method: 'keyboard',
            is_pro: isPro,
          });
          const a = document.createElement('a');
          a.href = url;
          a.download = `qr-${activeTemplate.layout}-${selectedType}-${Date.now()}.png`;
          a.click();
        }
        return;
      }

      // Cmd/Ctrl + Shift + C -> Copy SVG
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        if (currentPayload) {
          const svg = await QRCode.toString(currentPayload, {
            type: 'svg',
            margin: activeTemplate.design.margin,
            color: { dark: activeTemplate.design.fgColor, light: activeTemplate.design.bgColor },
            errorCorrectionLevel: activeTemplate.design.errorCorrectionLevel,
          });
          navigator.clipboard.writeText(svg);
        }
        return;
      }

      // Cmd/Ctrl + P -> Print
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrintSingle();
        return;
      }

      // 1-9 to switch type when not typing in form inputs
      if (!isInput && !e.metaKey && !e.ctrlKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 9) {
          const targetType = QR_TYPE_LIST[num - 1];
          if (targetType) {
            setSelectedType(targetType);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentPayload, activeTemplate, selectedType, summary, extraTemplateInfo, outputSettings.imageSize]);

  return (
    <div className="min-h-screen bg-[#f5f7fb] flex flex-col selection:bg-blue-700 selection:text-white font-sans text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <div className="flex min-h-screen flex-col print:hidden">
        <Header
        activeView={activeView}
        setActiveView={setActiveView}
        historyCount={history.length}
        isPro={isPro}
        onOpenPro={openProModal}
        onOpenPrivacy={() => setIsPrivacyOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenTemplates={() => setIsTemplatesModalOpen(true)}
      />

        {/* Main Content Workspace Area */}
        <main className="flex-1 min-w-0 max-w-6xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8">
        {/* Workflow Hub */}
        {activeView === 'workflows' && (
          <WorkflowHub
            onOpenCheckin={() => setActiveView('checkin')}
            onOpenBulkPrint={() => setActiveView('bulk-print')}
            onOpenAssets={() => setActiveView('assets')}
            onOpenInventory={() => setActiveView('inventory')}
            onOpenRooms={() => setActiveView('rooms')}
            onOpenPayment={() => setActiveView('payment')}
            onOpenEquipmentMaintenance={() => setActiveView('equipment-maintenance')}
          />
        )}

        {/* Bulk QR Print Workflow */}
        {activeView === 'bulk-print' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="bulk-print" />
          <BulkPrintWorkflow
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              setBatchPrintState({ isOpen: true, items });
            }}
          />

          </div>
        )}

        {/* Asset Management Workflow */}
        {activeView === 'assets' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="assets" />
          <AssetWorkflow
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              setBatchPrintState({ isOpen: true, items });
            }}
          />

          </div>
        )}

        {/* Inventory Counting Workflow */}
        {activeView === 'inventory' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="inventory" />
          <InventoryWorkflow
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              setBatchPrintState({ isOpen: true, items });
            }}
          />

          </div>
        )}

        {/* Room Management Workflow */}
        {activeView === 'rooms' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="rooms" />
          <RoomWorkflow
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              setBatchPrintState({ isOpen: true, items });
            }}
          />

          </div>
        )}

        {/* Equipment Maintenance Workflow */}
        {activeView === 'equipment-maintenance' && (
          <div className="w-full">
          <EquipmentMaintenanceWorkflow
            onBack={() => setActiveView('workflows')}
          />

          </div>
        )}

        {/* Payment Collection Workflow */}
        {activeView === 'payment' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="payment" />
          <PaymentWorkflow
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              setBatchPrintState({ isOpen: true, items });
            }}
          />

          </div>
        )}

        {/* Check-in Workflow */}
        {activeView === 'checkin' && (
          <div className="w-full">
            <InlineWorkflowConfiguration workflowId="checkin" />
          <CheckinView
            isPro={isPro}
            onOpenPro={openProModal}
            onBack={() => setActiveView('workflows')}
            onGenerateAndPrint={(items) => {
              if (!isPro) {
                openProModal('workflow_checkin_print');
                return;
              }
              setBatchPrintState({ isOpen: true, items });
              trackEvent('workflow_checkin_qr_print_opened', { count: items.length });
            }}
          />

          </div>
        )}

        {/* Generator View */}
        {activeView === 'generator' && (
          <div className="space-y-3 sm:space-y-5">
            {/* Generator heading */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  {t('qrGenerator')}
                </h1>
                <p className="text-sm text-slate-600 mt-1">
                  {tx('Chọn loại mã, nhập nội dung và tải QR của bạn.', 'Choose a type, enter content and download your QR.')}
                </p>
              </div>


            </div>

            {/* Horizontal Type Selector */}
            <div className="min-w-0">
              <QrTypeSelector
                selectedType={selectedType}
                onSelectType={setSelectedType}
              />
            </div>

            {/* Two-Column Studio Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-3 sm:gap-4 items-start">
              {/* Left Column: Input / Configuration (7 cols on desktop) */}
              <div className="min-w-0 lg:col-span-7 lg:col-start-1 lg:row-start-1 bg-white border border-slate-200 rounded-2xl p-3 sm:p-5 shadow-sm">
                {/* Active Type Form */}
                <div className="min-w-0">
                  {selectedType === 'url' && (
                    <UrlForm
                      data={formData.url}
                      onChange={(d) => updateFormData('url', d)}
                    />
                  )}
                  {selectedType === 'payment' && (
                    <PaymentForm
                      data={formData.payment}
                      onChange={(d) => updateFormData('payment', d)}
                    />
                  )}
                  {selectedType === 'wifi' && (
                    <WifiForm
                      data={formData.wifi}
                      onChange={(d) => updateFormData('wifi', d)}
                    />
                  )}
                  {selectedType === 'contact' && (
                    <ContactForm
                      data={formData.contact}
                      onChange={(d) => updateFormData('contact', d)}
                    />
                  )}
                  {selectedType === 'text' && (
                    <TextForm
                      data={formData.text}
                      onChange={(d) => updateFormData('text', d)}
                    />
                  )}
                  {selectedType === 'email' && (
                    <EmailForm
                      data={formData.email}
                      onChange={(d) => updateFormData('email', d)}
                    />
                  )}
                  {selectedType === 'phone' && (
                    <PhoneForm
                      data={formData.phone}
                      onChange={(d) => updateFormData('phone', d)}
                    />
                  )}
                  {selectedType === 'sms' && (
                    <SmsForm
                      data={formData.sms}
                      onChange={(d) => updateFormData('sms', d)}
                    />
                  )}
                  {selectedType === 'location' && (
                    <LocationForm
                      data={formData.location}
                      onChange={(d) => updateFormData('location', d)}
                    />
                  )}
                  {selectedType === 'event' && (
                    <EventForm
                      data={formData.event}
                      onChange={(d) => updateFormData('event', d)}
                    />
                  )}
                </div>

              </div>

              {/* Right Column: QR Preview (5 cols on desktop, sticky on large screens) */}
              <div className="min-w-0 lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-20 self-start">
                <QRPreview
                  payload={currentPayload}
                  type={selectedType}
                  title={summary.title}
                  subtitle={summary.subtitle}
                  templates={templates}
                  activeTemplate={activeTemplate}
                  onSelectTemplate={(templateId) => {
                  trackEvent('template_selected', { template_id: templateId, source: 'generator' });
                  setHistoryDesignOverride(null);
                  setActiveTemplateId(templateId);
                }}
                  isGenerating={isPending}
                  extraTemplateInfo={extraTemplateInfo}
                  onOpenTemplateStudio={() => setIsTemplatesModalOpen(true)}
                  onSaveToHistory={handleSaveToHistory}
                  onPrintSingle={handlePrintSingle}
                  isPro={isPro}
                  onOpenPro={openProModal}
                  onOpenMetricHandoff={handleOpenMetricHandoff}
                   outputSettings={outputSettings}
                />
              </div>
              {/* Keep essential QR output before advanced styling on phones. */}
              <div className="min-w-0 lg:col-span-7 lg:col-start-1 lg:row-start-2 bg-white border border-slate-200 rounded-2xl p-3 sm:p-5 shadow-sm">
                <CustomizePanel
                  design={activeTemplate.design}
                  onChange={handleUpdateDesign}
                  isPaymentType={selectedType === 'payment'}
                  isPro={isPro}
                  onOpenPro={openProModal}
                  standalone
                />
              </div>
            </div>
          </div>
        )}

        {/* Scanner View */}
        {activeView === 'scanner' && (
          <ScannerView
            onBackToGenerator={() => setActiveView('generator')}
            onLoadIntoGenerator={handleLoadFromScanner}
          />
        )}

        {/* History View */}
        {activeView === 'history' && (
          <HistoryView
            items={history}
            onRestore={handleRestoreHistory}
            onDelete={handleDeleteHistory}
            onClearAll={handleClearHistory}
            onBackToGenerator={() => setActiveView('generator')}
            isPro={isPro}
            onOpenPro={openProModal}
            onImport={handleImportToHistory}
            onBatchPrint={handleBatchPrintFromHistory}
          />
        )}

        </main>

        {/* Footer */}
        <footer className="mt-auto border-t border-neutral-200/80 bg-white py-4 print:hidden">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between text-xs text-neutral-500 gap-2">
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-semibold text-neutral-900">QR Tools</span>
            <span>·</span>
            <span>{t('brandTagline')}</span>
          </div>
          <div className="flex flex-wrap items-center justify-start sm:justify-end gap-x-3 gap-y-2 max-w-full text-neutral-600">
            <a href="/terms.html" className="hover:text-neutral-900 transition-colors">Điều khoản</a>
            <span>·</span>
            <a href="/privacy.html" className="hover:text-neutral-900 transition-colors">Bảo mật</a>
            <span>·</span>
            <a href="/refund.html" className="hover:text-neutral-900 transition-colors">Hoàn tiền</a>
            <span>·</span>
            <button
              onClick={() => setIsShortcutsOpen(true)}
              className="hover:text-neutral-900 transition-colors cursor-pointer font-mono"
            >
              Shortcuts (?)
            </button>
            <span>·</span>
            <a href="mailto:thang@thangdc.com" className="hover:text-neutral-900 transition-colors">thang@thangdc.com</a>
            <span>·</span>
            <button
              onClick={() => openProModal('footer')}
              className="hover:text-neutral-900 transition-colors cursor-pointer"
            >
              {isPro ? t('proActive') : t('upgradePro')}
            </button>
          </div>
        </div>
        </footer>
      </div>

      {/* Unified Multi-QR & Card Print Modal */}
      <BatchCardPrintModal
        isOpen={batchPrintState.isOpen}
        onClose={() => setBatchPrintState({ isOpen: false, items: [] })}
        items={batchPrintState.items}
        templates={templates}
        activeTemplateId={activeTemplateId}
        onSelectTemplate={setActiveTemplateId}
        outputSettings={outputSettings}
      />

      {/* Template Manager / Studio Modal */}
      <TemplateEditorModal
        isOpen={isTemplatesModalOpen}
        onClose={() => setIsTemplatesModalOpen(false)}
        templates={templates}
        activeTemplateId={activeTemplateId}
        onSelectTemplate={(templateId) => {
          trackEvent('template_selected', { template_id: templateId, source: 'template_manager' });
          setActiveTemplateId(templateId);
        }}
        onSetDefaultTemplate={handleSetDefaultTemplate}
        onSaveTemplate={handleSaveTemplate}
        onDeleteTemplate={handleDeleteTemplate}
      />

      {/* Metric Print Handoff Modal */}
      <PrintHandoffModal
        isOpen={isMetricModalOpen}
        onClose={() => setIsMetricModalOpen(false)}
        payload={currentPayload}
        template={activeTemplate}
        outputSettings={outputSettings}
        onOutputSettingsChange={setOutputSettings}
        isPro={isPro}
        onOpenPro={openProModal}
      />

      {/* Shortcuts Cheatsheet Modal */}
      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      {/* Privacy Guarantee Modal */}
      <PrivacyModal
        isOpen={isPrivacyOpen}
        onClose={() => setIsPrivacyOpen(false)}
      />

      {/* Pro Modal */}
      <ProModal
        isOpen={isProModalOpen}
        onClose={() => setIsProModalOpen(false)}
        isPro={isPro}
        onTogglePro={handleTogglePro}
        initialPlan={proInitialPlan}
      />
    </div>
  );
}