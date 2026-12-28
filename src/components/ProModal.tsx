import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, Loader2, ExternalLink, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../i18n';
import { trackEvent, trackPurchase } from '../utils/analytics';
import { shouldPollCheckout, isConfirmedActivation, licenseDaysRemaining } from '../services/checkoutConfirmation';
import {
  activateProLicense,
  createProOrder,
  getDeviceId,
  getOrderStatus,
  getInvoice,
  submitSePayCheckout,
  validateProLicense,
  deactivateProLicense,
  type ProPlan,
} from '../services/revenueService';

interface ProModalProps {
  isOpen: boolean;
  onClose: () => void;
  isPro: boolean;
  onTogglePro: (val: boolean) => void;
  initialPlan?: ProPlan;
}

export const ProModal: React.FC<ProModalProps> = ({ isOpen, onClose, isPro, onTogglePro, initialPlan }) => {
  const { tx } = useLanguage();
  const [plan, setPlan] = useState<ProPlan>('monthly');
  const [email, setEmail] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [orderCode, setOrderCode] = useState('');
  const [amount, setAmount] = useState(0);
  const [paymentStarted, setPaymentStarted] = useState(false);
  const [paymentReceived, setPaymentReceived] = useState(false);
  const [paidLicenseKey, setPaidLicenseKey] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paymentPaused, setPaymentPaused] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);
  const pollWindow = useRef<{ orderCode: string; startedAt: number } | null>(null);
  const checkoutInFlight = useRef(false);
  const activationRequest = useRef<{ orderCode: string; key: string; promise: ReturnType<typeof activateProLicense> } | null>(null);
  const trackedOrder = useRef('');
  const latest = useRef({ onTogglePro, tx });
  latest.current = { onTogglePro, tx };
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<'active' | 'checkout' | 'license'>('active');
  const [copied, setCopied] = useState(false);
  const [activeDevices, setActiveDevices] = useState<number | null>(null);
  const [maxDevices, setMaxDevices] = useState<number | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const [lastPaidOrderCode, setLastPaidOrderCode] = useState('');
  const [invoiceLoading, setInvoiceLoading] = useState(false);

  const ORDER_SESSION_KEY = 'qr_tools_checkout_session';
  const ORDER_POLL_TIMEOUT_MS = 10 * 60 * 1000;

  const readOrderSession = (expectedOrderCode?: string) => {
    try {
      const raw = localStorage.getItem(ORDER_SESSION_KEY);
      if (!raw) return null;
      const saved = JSON.parse(raw) as { email?: string; orderCode?: string; startedAt?: number; paidConfirmed?: boolean };
      return expectedOrderCode && saved.orderCode !== expectedOrderCode ? null : saved;
    } catch { return null; }
  };

  const clearOrderSession = () => {
    pollWindow.current = null;
    try { localStorage.removeItem(ORDER_SESSION_KEY); } catch { /* ignore storage errors */ }
  };

  const copyLicenseKey = async () => {
    if (!licenseKey) return;
    try {
      await navigator.clipboard.writeText(licenseKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setMessage(tx('Không thể sao chép License Key.', 'Unable to copy the License Key.'));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setMessage(null);
      setLoading(false);
      setChecking(false);
      setCopied(false);
      return;
    }

    setPlan(initialPlan || 'monthly');

    try {
      const savedExpiry = localStorage.getItem('qr_tools_pro_expires_at');
      if (savedExpiry) setExpiresAt(savedExpiry);
      const savedKey = localStorage.getItem('qr_tools_license_key');
      if (savedKey) setLicenseKey(savedKey);
      const savedOrderCode = localStorage.getItem('qr_tools_last_paid_order_code');
      if (savedOrderCode) setLastPaidOrderCode(savedOrderCode);
      const savedEmail = localStorage.getItem('qr_tools_license_email');
      if (savedEmail) setEmail(savedEmail);
      setActivePanel(isPro ? 'active' : 'checkout');
      const raw = localStorage.getItem(ORDER_SESSION_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        email?: string;
        orderCode?: string;
        amount?: number;
        plan?: ProPlan;
        startedAt?: number;
        paidConfirmed?: boolean;
      };
      if (saved.email && saved.orderCode) {
        if (!saved.startedAt || Date.now() - saved.startedAt >= ORDER_POLL_TIMEOUT_MS) {
          // A local polling window is not an authoritative order expiry.
          saved.startedAt = Date.now();
          try { localStorage.setItem(ORDER_SESSION_KEY, JSON.stringify(saved)); } catch { /* retain the current session */ }
        }
        pollWindow.current = { orderCode: saved.orderCode, startedAt: saved.startedAt || Date.now() };
        setPaymentReceived(!!saved.paidConfirmed);
        setEmail(saved.email);
        setOrderCode(saved.orderCode);
        setAmount(saved.amount || 0);
        if (saved.plan) setPlan(saved.plan);
        setPaymentStarted(true);
        setActivePanel('checkout');
      }
    } catch {
      clearOrderSession();
    }
  }, [isOpen, isPro, initialPlan]);

  useEffect(() => {
    if (!isOpen || !isPro || paymentStarted) return;
    let cancelled = false;

    const restoreLicenseStatus = async () => {
      try {
        const savedEmail = localStorage.getItem('qr_tools_license_email');
        const activationToken = localStorage.getItem('qr_tools_activation_token');
        if (!savedEmail || !activationToken) return;

        const result = await validateProLicense(savedEmail, getDeviceId(), activationToken);
        if (cancelled) return;

        if (result.success && result.expiresAt) {
          setExpiresAt(result.expiresAt);
          setActiveDevices(result.activeDevices ?? null);
          setMaxDevices(result.maxDevices ?? null);
          localStorage.setItem('qr_tools_pro_expires_at', result.expiresAt);
          return;
        }

        localStorage.removeItem('qr_tools_pro_expires_at');
        onTogglePro(false);
        setActivePanel('checkout');
        setMessage(tx('License đã hết hạn hoặc không còn hợp lệ. Bạn có thể gia hạn hoặc nhập License Key khác.', 'The license has expired or is no longer valid. You can renew or enter another License Key.'));
      } catch {
        if (cancelled) return;
        // Fail closed when the server cannot verify the license.
        localStorage.removeItem('qr_tools_pro');
        localStorage.removeItem('qr_tools_pro_expires_at');
        onTogglePro(false);
        setActivePanel('checkout');
        setMessage(tx('Không thể xác minh License. Pro đã tạm khóa; vui lòng thử lại khi có kết nối.', 'Unable to verify the license. Pro access is temporarily locked; please try again when connected.'));
      }
    };

    void restoreLicenseStatus();
    return () => { cancelled = true; };
  }, [isOpen, isPro, paymentStarted, onTogglePro, tx]);

  useEffect(() => {
    if (!shouldPollCheckout(isOpen, paymentStarted, orderCode, email)) return;
    let cancelled = false;
    let inFlight = false;
    setPaymentPaused(false);
    let paidConfirmed = paymentReceived || !!readOrderSession(orderCode)?.paidConfirmed || activationRequest.current?.orderCode === orderCode;
    const tx = (vi: string, en: string) => latest.current.tx(vi, en);
    const onTogglePro = (value: boolean) => latest.current.onTogglePro(value);
    let pollPaused = false;
    let settled = false;
    const showPaused = () => {
      if (cancelled || settled) return;
      setPaymentPaused(true);
      setChecking(false);
      setLoading(false);
      setMessage(paidConfirmed
        ? tx('Đã thanh toán. Tiếp tục kiểm tra để kích hoạt License. Không thanh toán lại.', 'Payment received. Resume checking to activate the license. Do not pay again.')
        : tx('Tạm dừng kiểm tra. Tiếp tục kiểm tra đơn hàng hiện tại; không thanh toán lại.', 'Payment checking paused. Resume checking the existing order; do not pay again.'));
    };

    const check = async () => {
      if (cancelled || inFlight || pollPaused || settled) return;
      inFlight = true;
      setChecking(true);
      try {
        const result = await getOrderStatus(email, orderCode);
        if (cancelled) return;

        paidConfirmed = paidConfirmed || !!readOrderSession(orderCode)?.paidConfirmed;
        if (!paidConfirmed && result.success && (result.status === 'expired' || result.status === 'cancelled')) {
          settled = true;
          clearOrderSession();
          setPaymentStarted(false);
          setOrderCode('');
          setAmount(0);
          return;
        }

        if (!result.success || result.status !== 'paid') return;
        paidConfirmed = true;
        setPaymentReceived(true);
        try {
          const raw = localStorage.getItem(ORDER_SESSION_KEY);
          if (raw) {
            const saved = JSON.parse(raw);
            if (saved.orderCode === orderCode) localStorage.setItem(ORDER_SESSION_KEY, JSON.stringify({ ...saved, paidConfirmed: true }));
          }
        } catch { /* ignore storage errors */ }
        if (!result.licenseKey) {
          setMessage(tx('Đã nhận thanh toán. Đang chờ cấp License, không thanh toán lại.', 'Payment received. Waiting for the license; do not pay again.'));
          return;
        }

        setPaidLicenseKey(result.licenseKey);
        setLicenseKey(result.licenseKey);
        setLoading(true);

        try {
          // Reuse an in-flight (or confirmed) activation across close/reopen in this modal.
          const existing = activationRequest.current;
          const request = existing?.orderCode === orderCode && existing.key === result.licenseKey
            ? existing
            : { orderCode, key: result.licenseKey, promise: activateProLicense(email.trim(), result.licenseKey, getDeviceId()) };
          activationRequest.current = request;
          let activation;
          try {
            activation = await request.promise;
          } catch (error) {
            if (activationRequest.current === request) activationRequest.current = null;
            throw error;
          }
          if (!isConfirmedActivation(activation) && activationRequest.current === request) activationRequest.current = null;

          if (cancelled) return;

          // Preserve the previous entitlement until the new activation is confirmed.
          if (!isConfirmedActivation(activation)) {
            setMessage(tx(
              'Đã nhận thanh toán nhưng chưa kích hoạt được Pro mới. Hệ thống sẽ tự thử lại; không cần thanh toán lần nữa.',
              'Payment received, but the new Pro license could not be activated. We will retry automatically; do not pay again.',
            ));
            return;
          }

          settled = true;
          let lastTracked = '';
          try { lastTracked = localStorage.getItem('qr_tools_last_paid_order_code') || ''; } catch { /* ignore storage errors */ }
          const shouldTrack = trackedOrder.current !== orderCode && lastTracked !== orderCode;
          trackedOrder.current = orderCode;
          setExpiresAt(activation.expiresAt!);
          setActiveDevices(activation.activeDevices ?? null);
          setMaxDevices(activation.maxDevices ?? null);
          try {
            localStorage.setItem('qr_tools_pro_expires_at', activation.expiresAt!);
            localStorage.setItem('qr_tools_license_email', email.trim());
            localStorage.setItem('qr_tools_license_key', result.licenseKey);
            localStorage.setItem('qr_tools_activation_token', activation.activationToken!);
            localStorage.setItem('qr_tools_last_paid_order_code', orderCode);
          } catch { /* ignore storage errors */ }
          setLastPaidOrderCode(orderCode);
          clearOrderSession();
          setPaymentStarted(false);
          setPaymentReceived(false);
          setPaidLicenseKey('');
          setOrderCode('');
          setAmount(0);
          if (shouldTrack) {
            trackEvent('pro_payment_confirmed', { plan, amount });
            if (amount > 0) trackPurchase({ transactionId: orderCode, value: amount, plan });
            trackEvent('pro_license_activated', { source: 'payment', plan });
          }
          onTogglePro(true);
          setActivePanel('active');
          setMessage(tx(
            'Thanh toán thành công. Pro đã được tự động kích hoạt trên thiết bị này.',
            'Payment received. Pro has been activated automatically on this device.',
          ));
        } catch {
          if (!cancelled) {
            setMessage(tx('Đã nhận thanh toán nhưng chưa kích hoạt được Pro mới. Hệ thống sẽ tự thử lại; không cần thanh toán lần nữa.', 'Payment received, but the new Pro license could not be activated. We will retry automatically; do not pay again.'));
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      } catch {
        // Best-effort polling.
      } finally {
        inFlight = false;
        if (!cancelled) {
          setChecking(false);
          if (pollPaused && !settled) showPaused();
        }
      }
    };

    const startedAt = pollWindow.current?.orderCode === orderCode
      ? pollWindow.current.startedAt
      : Number(readOrderSession(orderCode)?.startedAt || Date.now());
    const elapsed = Math.max(0, Date.now() - startedAt);
    const remaining = elapsed >= ORDER_POLL_TIMEOUT_MS ? ORDER_POLL_TIMEOUT_MS : Math.max(1000, ORDER_POLL_TIMEOUT_MS - elapsed);
    const timer = window.setInterval(check, 4000);
    const timeout = window.setTimeout(() => {
      if (cancelled || settled) return;
      // Pause new polls, but let an already-started check/activation finish.
      // The unresolved order remains recoverable on close/reopen.
      pollPaused = true;
      window.clearInterval(timer);
      if (!inFlight) showPaused();
    }, remaining);
    void check();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(timeout);
    };
  }, [email, isOpen, paymentStarted, orderCode, plan, amount, pollEpoch]);

  if (!isOpen) return null;

  const printInvoice = async () => {
    if (!email.trim()) {
      setMessage(tx('Vui lòng nhập email đã dùng để thanh toán.', 'Enter the email used for payment.'));
      return;
    }

    setInvoiceLoading(true);
    setMessage(null);
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      setInvoiceLoading(false);
      setMessage(tx('Trình duyệt đã chặn cửa sổ hóa đơn. Hãy cho phép popup rồi thử lại.', 'Your browser blocked the invoice window. Allow popups and try again.'));
      return;
    }

    const escapeHtml = (value: unknown) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

    try {
      const result = await getInvoice(email.trim(), lastPaidOrderCode || undefined);
      if (!result.success || !result.invoice) throw new Error(result.message || tx('Không tìm thấy hóa đơn.', 'Invoice not found.'));

      const invoice = result.invoice;
      const issuedAt = new Date(invoice.issued_at).toLocaleString(tx('vi-VN', 'en-US'));
      const planLabel = invoice.plan === 'yearly' ? tx('Pro — Gói năm', 'Pro — Yearly') : tx('Pro — Gói tháng', 'Pro — Monthly');
      const paymentLabel = invoice.payment_method === 'sepay_gateway' ? 'SePay' : invoice.payment_method;

      printWindow.document.write(`<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(invoice.invoice_number)}</title>
<style>
body{font-family:Arial,sans-serif;margin:0;padding:40px;color:#171717;background:#f5f5f5}
.sheet{max-width:760px;margin:0 auto;background:#fff;padding:44px;border:1px solid #e5e5e5}
.header{display:flex;justify-content:space-between;gap:30px;border-bottom:2px solid #171717;padding-bottom:22px}
h1{font-size:24px;margin:0 0 6px}.muted{color:#737373;font-size:13px}.meta{text-align:right;font-size:13px;line-height:1.7}
.section{margin-top:28px}.section-title{font-size:12px;font-weight:700;text-transform:uppercase;color:#737373;margin-bottom:10px}
table{width:100%;border-collapse:collapse}th,td{padding:12px 0;border-bottom:1px solid #e5e5e5;text-align:left;font-size:14px}th:last-child,td:last-child{text-align:right}
.total{display:flex;justify-content:flex-end;margin-top:18px;font-size:20px;font-weight:700}.note{margin-top:30px;padding:12px;background:#f5f5f5;color:#737373;font-size:12px;line-height:1.5}
@media print{body{background:#fff;padding:0}.sheet{border:0;max-width:none;padding:20px}}
</style></head><body>
<div class="sheet">
<div class="header"><div><h1>${escapeHtml(invoice.product_name)}</h1><div class="muted">Biên nhận thanh toán</div></div>
<div class="meta"><strong>${escapeHtml(invoice.invoice_number)}</strong><br>${escapeHtml(issuedAt)}</div></div>
<div class="section"><div class="section-title">Khách hàng</div><div>${escapeHtml(invoice.customer_email)}</div></div>
<div class="section"><table><thead><tr><th>Sản phẩm</th><th>Thành tiền</th></tr></thead>
<tbody><tr><td>${escapeHtml(planLabel)}</td><td>${Number(invoice.subtotal).toLocaleString('vi-VN')} ₫</td></tr></tbody></table>
<div class="total">Tổng thanh toán: ${Number(invoice.total).toLocaleString('vi-VN')} ₫</div></div>
<div class="section"><div class="section-title">Thanh toán</div><div>Phương thức: ${escapeHtml(paymentLabel)}</div><div>Mã giao dịch: ${escapeHtml(invoice.payment_reference || '')}</div></div>
<div class="note">Đây là biên nhận thanh toán cho QR Tools Pro. Tài liệu này không thay thế hóa đơn điện tử VAT theo quy định pháp luật.</div>
</div><script>window.onload=function(){window.print();}</script></body></html>`);
      printWindow.document.close();
    } catch (error) {
      printWindow.close();
      setMessage(error instanceof Error ? error.message : tx('Không thể tải hóa đơn.', 'Unable to load invoice.'));
    } finally {
      setInvoiceLoading(false);
    }
  };

  const deactivateCurrentDevice = async () => {
    const savedEmail = localStorage.getItem('qr_tools_license_email') || email.trim();
    const savedLicenseKey = localStorage.getItem('qr_tools_license_key') || licenseKey.trim();
    const activationToken = localStorage.getItem('qr_tools_activation_token');
    if (!savedEmail || !savedLicenseKey) {
      setMessage(tx('Không tìm thấy thông tin License của thiết bị này.', 'This device license information could not be found.'));
      return;
    }

    if (!window.confirm(tx(
      'Xóa kích hoạt trên thiết bị này? Sau đó bạn có thể kích hoạt License trên thiết bị khác.',
      'Remove activation from this device? You can then activate the License on another device.',
    ))) return;

    setDeactivating(true);
    setMessage(null);
    try {
      const result = await deactivateProLicense(savedEmail, getDeviceId(), activationToken || undefined, savedLicenseKey);
      if (!result.success) throw new Error(result.message || tx('Không thể xóa kích hoạt.', 'Unable to remove device activation.'));
      localStorage.removeItem('qr_tools_activation_token');
      localStorage.removeItem('qr_tools_pro');
      localStorage.removeItem('qr_tools_pro_expires_at');
      localStorage.removeItem('qr_tools_license_key');
      localStorage.removeItem('qr_tools_license_email');
      localStorage.removeItem('qr_tools_last_paid_order_code');
      clearOrderSession();
      setPaymentStarted(false);
      setOrderCode('');
      setAmount(0);
      setLicenseKey('');
      setLastPaidOrderCode('');
      setExpiresAt(null);
      setActiveDevices(result.activeDevices ?? null);
      setMaxDevices(result.maxDevices ?? null);
      onTogglePro(false);
      setActivePanel('license');
      setMessage(tx('Đã xóa thiết bị này khỏi License. Bạn có thể kích hoạt trên thiết bị khác.', 'This device has been removed from the License. You can activate it on another device.'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : tx('Không thể xóa kích hoạt.', 'Unable to remove device activation.'));
    } finally {
      setDeactivating(false);
    }
  };

  const openCheckout = () => {
    trackEvent('pro_checkout_open', { source: isPro || licenseKey ? 'renew' : 'upgrade' });
    if (paymentStarted || orderCode || readOrderSession()?.orderCode) {
      setActivePanel('checkout');
      return;
    }
    setMessage(null);
    setPaymentStarted(false);
    setPaymentReceived(false);
    setPaidLicenseKey('');
    setOrderCode('');
    setAmount(0);
    clearOrderSession();
    setActivePanel('checkout');
  };

  const openLicense = () => {
    setMessage(null);
    setActivePanel('license');
    try {
      const savedEmail = localStorage.getItem('qr_tools_license_email');
      const savedKey = localStorage.getItem('qr_tools_license_key');
      if (savedEmail) setEmail(savedEmail);
      if (savedKey) setLicenseKey(savedKey);
    } catch { /* ignore storage errors */ }
  };

  const startCheckout = async () => {
    if (paymentReceived || paymentStarted || orderCode || loading || checkoutInFlight.current) return;
    if (readOrderSession()?.orderCode) {
      setMessage(tx('Đã có đơn hàng. Mở lại để kiểm tra, không thanh toán lại.', 'An order already exists. Reopen to check it; do not pay again.'));
      return;
    }
    if (!email.trim()) {
      setMessage(tx('Vui lòng nhập email nhận License.', 'Enter the email for your license.'));
      return;
    }

    checkoutInFlight.current = true;
    setLoading(true);
    setMessage(null);
    try {
      const result = await createProOrder(email.trim(), plan);
      if (!result.success || !result.orderCode || !result.checkoutEndpoint || !result.checkoutFields) {
        throw new Error(result.message || 'Không thể tạo đơn hàng.');
      }

      trackEvent('pro_checkout_started', { plan, amount: result.amount || 0 });
      setOrderCode(result.orderCode);
      setAmount(result.amount || 0);
      pollWindow.current = { orderCode: result.orderCode, startedAt: Date.now() };
      try {
        localStorage.setItem(ORDER_SESSION_KEY, JSON.stringify({
          email: email.trim(),
          orderCode: result.orderCode,
          amount: result.amount || 0,
          plan,
          startedAt: pollWindow.current.startedAt,
        }));
      } catch { /* polling still works for the current tab */ }
      const paymentWindow = submitSePayCheckout(result.checkoutEndpoint, result.checkoutFields);

      if (!paymentWindow) {
        clearOrderSession();
        setPaymentStarted(false);
        setOrderCode('');
        setAmount(0);
        setMessage(tx(
          'Trình duyệt đã chặn cửa sổ thanh toán. Hãy cho phép popup rồi bấm thanh toán lại.',
          'Your browser blocked the payment window. Allow popups and try again.',
        ));
        return;
      }

      setPaymentStarted(true);
      setMessage(tx(
        'Đã mở trang thanh toán SePay. Sau khi thanh toán xong, quay lại tab này để hệ thống tự xác nhận.',
        'SePay checkout is open. After payment, return to this tab and it will confirm automatically.',
      ));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không thể tạo đơn hàng.');
    } finally {
      checkoutInFlight.current = false;
      setLoading(false);
    }
  };

  const activate = async () => {
    if (!email.trim() || !licenseKey.trim()) {
      setMessage(tx('Cần email và License Key.', 'Email and License Key are required.'));
      return;
    }

    setLoading(true);
    setMessage(null);
    try {
      const normalizedEmail = email.trim();
      const normalizedLicenseKey = licenseKey.trim();
      const result = await activateProLicense(normalizedEmail, normalizedLicenseKey, getDeviceId());
      if (!isConfirmedActivation(result)) throw new Error(result.message || 'Kích hoạt thất bại.');
      if (result.expiresAt) {
        setExpiresAt(result.expiresAt);
        setActiveDevices(result.activeDevices ?? null);
        setMaxDevices(result.maxDevices ?? null);
        try { localStorage.setItem('qr_tools_pro_expires_at', result.expiresAt); } catch { /* ignore storage errors */ }
      }
      try {
        localStorage.setItem('qr_tools_license_email', normalizedEmail);
        localStorage.setItem('qr_tools_license_key', normalizedLicenseKey);
        if (result.activationToken) localStorage.setItem('qr_tools_activation_token', result.activationToken);
      } catch { /* ignore storage errors */ }
      if (paymentReceived && paidLicenseKey === normalizedLicenseKey) {
        try { localStorage.setItem('qr_tools_last_paid_order_code', orderCode); } catch { /* ignore storage errors */ }
        setLastPaidOrderCode(orderCode);
        if (amount > 0) trackPurchase({ transactionId: orderCode, value: amount, plan });
        clearOrderSession();
        setPaymentReceived(false);
        setPaidLicenseKey('');
        setOrderCode('');
        setAmount(0);
      }
      trackEvent('pro_license_activated');
      onTogglePro(true);
      setActivePanel('active');
      setMessage(tx('Pro đã được kích hoạt trên thiết bị này.', 'Pro is activated on this device.'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Kích hoạt thất bại.');
    } finally {
      setLoading(false);
    }
  };

  const daysRemaining = licenseDaysRemaining(expiresAt);
  const isRenewal = isPro || !!licenseKey;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs">
      <div className="bg-white rounded-xl border border-neutral-200 shadow-xl max-w-xl w-full overflow-hidden">
        <div className="p-5 border-b border-neutral-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-md bg-blue-50 text-blue-600"><Sparkles className="w-4 h-4" /></span>
            <div>
              <h2 className="text-base font-semibold text-neutral-900">QR Tools Pro</h2>
              <p className="text-xs text-neutral-500">{tx('Tạo QR hàng loạt, xuất và in chuyên nghiệp.', 'Batch QR generation, export and professional printing.')}</p>
            </div>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 p-1 rounded cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        {isPro && activePanel === 'active' ? (
          <div className="p-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <Check className="w-6 h-6" />
              </div>
              <h3 className="text-base font-semibold text-neutral-900">{tx('Pro đang hoạt động', 'Pro is active')}</h3>
              <p className="mt-1 text-sm text-neutral-600">
                {tx('Bạn đã có đầy đủ tính năng Pro trên thiết bị này.', 'You already have access to all Pro features on this device.')}
              </p>
              {activeDevices !== null && maxDevices !== null && (
                <div className="mt-2 text-sm text-neutral-700">
                  <span className="text-neutral-500">{tx('Thiết bị', 'Devices')}:</span>{' '}
                  <span className="font-semibold">{activeDevices}/{maxDevices}</span>
                </div>
              )}
              <div className="mt-3 text-sm text-neutral-700">
                <span className="text-neutral-500">{tx('Hết hạn', 'Expires')}:</span>{' '}
                <span className="font-semibold">
                  {expiresAt
                    ? new Date(expiresAt).toLocaleDateString(tx('vi-VN', 'en-US'), { day: '2-digit', month: '2-digit', year: 'numeric' })
                    : tx('Chưa có thông tin', 'Not available')}
                </span>
              </div>
              {daysRemaining !== null && daysRemaining <= 7 && (
                <p role="status" className="mt-2 text-sm text-amber-800">
                  {tx('Pro sắp hết hạn. Bạn có thể mua gói mới khi cần tiếp tục sử dụng.', 'Pro expires soon. Purchase a new plan when you need continued access.')}
                </p>
              )}
              {licenseKey && (
                <div className="mt-4 text-left">
                  <label className="text-xs font-semibold text-neutral-700">{tx('License Key', 'License Key')}</label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      value={licenseKey}
                      readOnly
                      aria-label="License Key"
                      className="min-w-0 flex-1 h-9 px-3 text-xs bg-white border border-neutral-300 rounded-md font-mono"
                    />
                    <button
                      type="button"
                      onClick={copyLicenseKey}
                      className="shrink-0 h-9 px-3 rounded-md border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copied ? tx('Đã sao chép', 'Copied') : tx('Sao chép', 'Copy')}
                    </button>
                  </div>
                </div>
              )}
              <div className="mt-4 flex items-center justify-center gap-2">
                {email.trim() && (
                  <button
                    type="button"
                    onClick={printInvoice}
                    disabled={invoiceLoading}
                    className="h-8 rounded-md border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-50 px-3 text-xs font-medium text-neutral-700"
                  >
                    {invoiceLoading ? tx('Đang tải…', 'Loading…') : tx('Xem / In hóa đơn', 'View / Print invoice')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={openCheckout}
                  className="h-8 rounded-md bg-neutral-900 hover:bg-neutral-800 px-3 text-xs font-medium text-white"
                >
                  {tx('Gia hạn Pro', 'Renew Pro')}
                </button>
                <button
                  type="button"
                  onClick={openLicense}
                  className="h-8 rounded-md border border-neutral-300 bg-white hover:bg-neutral-50 px-3 text-xs font-medium text-neutral-700"
                >
                  {tx('Nhập License Key', 'Enter License Key')}
                </button>
              </div>
              <div className="mt-2 flex items-center justify-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={deactivateCurrentDevice}
                  disabled={deactivating}
                  className="text-red-600 hover:text-red-700 disabled:opacity-50"
                >
                  {deactivating ? tx('Đang xóa…', 'Removing…') : tx('Xóa thiết bị này', 'Remove this device')}
                </button>
                <span className="text-neutral-300">·</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="text-neutral-500 hover:text-neutral-800"
                >
                  {tx('Đóng', 'Close')}
                </button>
              </div>

              {message && <p role="status" className="mt-3 text-sm text-neutral-700">{message}</p>}
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {activePanel === 'checkout' && (
              <>
                {isRenewal && (
                  <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                    <p className="font-semibold">{tx('Gia hạn Pro', 'Renew Pro')}</p>
                    <p>{tx('Gói mới có thời hạn tính từ ngày thanh toán; thời gian còn lại của gói cũ không được cộng dồn.', 'The new plan starts on the payment date; remaining time on the old plan does not roll over.')}</p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {([['monthly', '59.000 ₫ / tháng'], ['yearly', '499.000 ₫ / năm']] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={paymentStarted || paymentReceived || loading}
                      onClick={() => {
                        setPlan(id);
                        trackEvent('pro_plan_selected', { plan: id });
                      }}
                      className={`rounded-lg border p-3 text-left ${plan === id ? 'border-blue-500 bg-blue-50' : 'border-neutral-200 hover:border-neutral-300'}`}
                    >
                      <div className="text-sm font-semibold text-neutral-900">{label}</div>
                      <div className="text-xs text-neutral-500 mt-1">
                        {id === 'yearly' ? tx('Dành cho người dùng thường xuyên', 'For regular users') : tx('Gói tháng linh hoạt', 'Flexible monthly plan')}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-neutral-700">{tx('Email nhận License', 'License email')}</label>
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    type="email"
                    disabled={paymentStarted || paymentReceived || loading}
                    placeholder="you@example.com"
                    className="w-full h-10 px-3 text-sm border border-neutral-300 rounded-lg focus:outline-hidden focus:border-blue-600"
                  />
                </div>

                {!paymentStarted ? (
                  <button
                    type="button"
                    disabled={loading || paymentReceived}
                    onClick={startCheckout}
                    className="w-full h-10 rounded-lg bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {isRenewal ? tx('Gia hạn qua SePay', 'Renew with SePay') : tx('Thanh toán qua SePay', 'Pay with SePay')}
                    <ExternalLink className="w-4 h-4" />
                  </button>
                ) : (
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-neutral-900">{tx('Đơn hàng', 'Order')}</span>
                      <span className="font-mono text-xs text-neutral-700">{orderCode}</span>
                    </div>
                    <div className="text-sm text-neutral-700">{amount.toLocaleString('vi-VN')} ₫</div>
                    <div className="text-xs text-neutral-500">
                      {paymentPaused ? tx('Đã tạm dừng kiểm tra. Tiếp tục kiểm tra đơn hàng.', 'Checking is paused. Resume to continue.') : checking ? tx('Đang chờ SePay xác nhận thanh toán…', 'Waiting for SePay payment confirmation…') : tx('Đang tự động kiểm tra trạng thái.', 'Payment status is checked automatically.')}
                    </div>
                    <button
                      type="button"
                      disabled={!paymentPaused || loading || checking || !orderCode}
                      onClick={() => {
                        if (!paymentPaused || loading || checking || !orderCode) return;
                        pollWindow.current = { orderCode, startedAt: Date.now() };
                        try {
                          const raw = localStorage.getItem(ORDER_SESSION_KEY);
                          if (raw) {
                            const saved = JSON.parse(raw);
                            if (saved.orderCode === orderCode) localStorage.setItem(ORDER_SESSION_KEY, JSON.stringify({ ...saved, startedAt: pollWindow.current.startedAt }));
                          }
                        } catch { /* in-memory window remains valid */ }
                        setPaymentPaused(false);
                        setMessage(null);
                        setPollEpoch(epoch => epoch + 1);
                      }}
                      className="w-full h-9 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-50 text-neutral-800 text-xs font-semibold"
                    >
                      {tx('Tiếp tục kiểm tra đơn hàng', 'Resume order check')}
                    </button>
                  </div>
                )}
              </>
            )}

            <div className="pt-2 border-t border-neutral-100">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-neutral-800 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-neutral-500" />
                  {tx('Kích hoạt License', 'Activate license')}
                </label>
                {isPro && (
                  <button type="button" disabled={paymentStarted || paymentReceived} onClick={() => setActivePanel('active')} className="text-xs text-neutral-500 hover:text-neutral-900">
                    {tx('Quay lại', 'Back')}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  value={licenseKey}
                  onChange={(e) => setLicenseKey(e.target.value)}
                  placeholder="License Key"
                  disabled={paymentStarted || paymentReceived}
                  className="flex-1 h-9 px-3 text-xs bg-white border border-neutral-300 rounded-md font-mono focus:outline-hidden focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={activate}
                  disabled={loading || paymentStarted || (paymentReceived && !paidLicenseKey)}
                  className="px-3.5 h-9 bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white rounded-md text-xs font-medium flex items-center gap-1.5"
                >
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {tx('Kích hoạt', 'Activate')}
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-2 text-xs text-neutral-600">
              {[tx('Batch Import Excel/CSV', 'Excel/CSV batch import'), tx('Xuất ZIP hàng loạt', 'Bulk ZIP export'), tx('In nhiều QR A4', 'Multi-QR A4 printing'), tx('Export độ phân giải cao', 'High-resolution export')].map((item) =>
                <div key={item} className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-emerald-600" />{item}</div>
              )}
            </div>

            {message && <div className="rounded-lg bg-neutral-50 border border-neutral-200 px-3 py-2 text-xs text-neutral-700">{message}</div>}
          </div>
        )}
      </div>
    </div>
  );
};
