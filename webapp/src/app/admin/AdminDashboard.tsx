"use client";

import { useEffect, useState, useRef, useCallback, type FormEvent } from "react";
import { resolveSupabaseClient, supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import NetworkStatus from "../components/NetworkStatus";
import Image from "next/image";
import dynamic from 'next/dynamic';
import AppVersionManager from "./AppVersionManager";
import BackendManager from "./BackendManager";
import DealsManager from "./DealsManager";
import FoodMarketplaceManager from "./FoodMarketplaceManager";
import LocationManager from "./LocationManager";
import FinanceManager from "./FinanceManager";
import NewDeliveryForm from "./NewDeliveryForm";
import { gpsQuality } from '@/lib/driver-operations';
import {
  BadgePercent,
  BarChart3,
  Hourglass,
  LogOut,
  MapPinned,
  Package,
  ServerCog,
  Smartphone,
  Store,
  Users,
  Wallet,
} from "lucide-react";

const LiveMap = dynamic(() => import('../components/LiveMap'), { ssr: false });
const AllDriversMap = dynamic(() => import('../components/AllDriversMap'), { ssr: false });

// ── Types ───────────────────────────────────────────────────────────────────

type Delivery = {
  id: string;
  customer_name: string;
  customer_phone: string;
  pickup_location: string;
  dropoff_location: string;
  package_type: string;
  service_type?: string | null;
  vehicle_category?: string;
  delivery_fee: string | null;
  status: string;
  driver_id: string | null;
  created_at: string;
  assigned_at?: string | null;
  offer_expires_at?: string | null;
  accepted_at?: string | null;
  fee_collection_method?: string;
  payment_confirmed_at?: string | null;
  owner_commission?: number | null;
  driver_earnings?: number | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  driver?: { name: string; phone: string; telegram_id: string; vehicle_type?: string; current_lat?: number; current_lng?: number; };
  pickup_lat?: number;
  pickup_lng?: number;
  dropoff_lat?: number;
  dropoff_lng?: number;
};

type Driver = {
  id: string;
  name: string;
  email?: string | null;
  phone: string;
  telegram_id: string;
  telegram_username: string;
  plate_number: string;
  personal_id_url: string;
  license_number?: string | null;
  licence_number?: string | null;
  driver_license_number?: string | null;
  license_url?: string | null;
  licence_url?: string | null;
  driver_license_url?: string | null;
  status: string;
  approval_status: string;
  vehicle_type?: string;
  is_active?: boolean;
  availability_paused?: boolean | null;
  current_lat?: number | null;
  current_lng?: number | null;
  last_location_update?: string | null;
  location_accuracy_m?: number | null;
  working_radius_km?: number | null;
  created_at?: string | null;
};

type DeliveryNotification = {
  id: string;
  customer_name: string;
  vehicle_category?: string;
  delivery_fee?: string | null;
  created_at: string;
  pickup_location: string;
  dropoff_location: string;
};
type CreditNotification = { id: string; title: string; body: string; created_at: string; read_at: string | null };

// ── Timeout config ───────────────────────────────────────────────────────────
type ModalPromptData = Record<string, string>;

const ASSIGN_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

function getSecondsLeft(assignedAt?: string | null, expiresAt?: string | null): number {
  if (!assignedAt) return 0;
  const deadline = expiresAt ? new Date(expiresAt).getTime() : new Date(assignedAt).getTime() + ASSIGN_TIMEOUT_MS;
  return Math.max(0, Math.floor((deadline - Date.now()) / 1000));
}

// ── Date filter helpers ──────────────────────────────────────────────────────
type DateRange = 'today' | 'week' | 'month' | 'all';

function filterByDate(deliveries: Delivery[], range: DateRange): Delivery[] {
  if (range === 'all') return deliveries;
  const now = new Date();
  return deliveries.filter(d => {
    const dt = new Date(d.created_at);
    if (range === 'today') {
      return dt.toDateString() === now.toDateString();
    }
    if (range === 'week') {
      const startOfWeek = new Date(now);
      const daysSinceMonday = startOfWeek.getDay() === 0
        ? 6
        : startOfWeek.getDay() - 1;
      startOfWeek.setDate(now.getDate() - daysSinceMonday);
      startOfWeek.setHours(0, 0, 0, 0);
      return dt >= startOfWeek && dt <= now;
    }
    if (range === 'month') {
      return dt.getMonth() === now.getMonth() && dt.getFullYear() === now.getFullYear();
    }
    return true;
  });
}

// ── Analytics helpers ────────────────────────────────────────────────────────
function getLast7Days(deliveries: Delivery[]) {
  const days: { label: string; count: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const label = d.toLocaleDateString('en-US', { weekday: 'short' });
    const count = deliveries.filter(del => new Date(del.created_at).toDateString() === d.toDateString()).length;
    days.push({ label, count });
  }
  return days;
}

function isFoodDelivery(delivery: Delivery): boolean {
  return delivery.service_type === 'food_marketplace' || delivery.package_type?.toLowerCase().startsWith('food:');
}

function foodItemName(delivery: Delivery): string {
  return delivery.package_type?.replace(/^food:\s*/i, '').trim() || 'Food order';
}

function pickupParts(delivery: Delivery): { place: string; phone?: string; address?: string } {
  const parts = delivery.pickup_location.split(' - ').map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3) {
    return { place: parts[0], phone: parts[1], address: parts.slice(2).join(' - ') };
  }
  const [place, phone] = parts;
  return { place: place || delivery.pickup_location, phone };
}

function shouldShowCancellationNotice(delivery: Delivery): boolean {
  if (!delivery.cancelled_by && !delivery.cancellation_reason) return false;
  return delivery.status === 'Pending' || delivery.status === 'Cancelled';
}

function coordinateLabel(lat?: number, lng?: number): string {
  if (lat == null || lng == null) return 'Not set';
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function valueText(value: unknown, fallback = 'N/A'): string {
  if (value == null) return fallback;
  const text = String(value).trim();
  return text.length > 0 ? text : fallback;
}

function formatDate(value?: string | null): string {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function driverLicenseNumber(driver: Driver): string {
  return valueText(
    driver.license_number ||
      driver.licence_number ||
      driver.driver_license_number
  );
}

function driverLicenseUrl(driver: Driver): string {
  return valueText(
    driver.license_url || driver.licence_url || driver.driver_license_url,
    ''
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"deliveries" | "drivers" | "pending" | "map" | "locations" | "analytics" | "deals" | "versions" | "food" | "finance" | "backend">("deliveries");
  const [filterStatus, setFilterStatus] = useState<string>("All");
  const [dateRange, setDateRange] = useState<DateRange>('today');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<DeliveryNotification[]>([]);
  const [creditNotifications, setCreditNotifications] = useState<CreditNotification[]>([]);
  const [messageAudience, setMessageAudience] = useState<'driver' | 'client' | 'both'>('driver');
  const [messageTitle, setMessageTitle] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [messageStatus, setMessageStatus] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const seenCreditIdsRef = useRef<Set<string> | null>(null);
  const [realtimeState, setRealtimeState] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>('connecting');
  const [, setTickKey] = useState(0); // force countdown re-render
  const [assigningDelivery, setAssigningDelivery] = useState<Delivery | null>(null); // for map-assisted assignment
  const [modalConfig, setModalConfig] = useState<{
    isOpen: boolean; type: 'confirm' | 'alert' | 'prompt' | 'map'; title: string; message: string;
    fields?: { name: string; label: string; value: string }[];
    mapData?: { deliveryId?: string; driverLat?: number; driverLng?: number; pickupLat?: number; pickupLng?: number; dropoffLat?: number; dropoffLng?: number; };
    onConfirm?: (data?: ModalPromptData) => void;
    onCancel?: () => void;
  }>({ isOpen: false, type: 'alert', title: '', message: '' });
  const router = useRouter();

  // ── Toast + Sound Notifications State ──────────────────────────────────
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const notificationSoundRef = useRef<AudioContext | null>(null);

  const playNotificationSound = useCallback(() => {
    try {
      const AudioContextConstructor =
        window.AudioContext ||
        (window as Window & typeof globalThis & {
          webkitAudioContext?: typeof AudioContext;
        }).webkitAudioContext;
      if (!AudioContextConstructor) return;
      const ctx = new AudioContextConstructor();
      notificationSoundRef.current = ctx;
      // Three ascending tones
      const playTone = (freq: number, startTime: number, duration: number) => {
        const oscillator = ctx.createOscillator();
        const gainNode = ctx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(ctx.destination);
        oscillator.frequency.setValueAtTime(freq, startTime);
        oscillator.type = 'triangle';
        gainNode.gain.setValueAtTime(0, startTime);
        gainNode.gain.linearRampToValueAtTime(0.85, startTime + 0.01);
        gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
        oscillator.start(startTime);
        oscillator.stop(startTime + duration);
      };
      const t = ctx.currentTime;
      playTone(650, t, 0.24);
      playTone(820, t + 0.27, 0.24);
      playTone(980, t + 0.54, 0.4);
    } catch (e) {
      console.warn('Audio notification not supported', e);
    }
  }, []);

  const addToast = useCallback((message: string) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message }]);
    playNotificationSound();
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  }, [playNotificationSound]);

  const loadCreditNotifications = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/notifications', { cache: 'no-store' });
      if (!response.ok) return;
      const rows = await response.json() as CreditNotification[];
      if (seenCreditIdsRef.current !== null) {
        const latest = rows.find(row => !seenCreditIdsRef.current!.has(row.id) && !row.read_at);
        if (latest) addToast(latest.body);
      }
      seenCreditIdsRef.current = new Set(rows.map(row => row.id));
      setCreditNotifications(rows);
    } catch (error) { console.error('Could not load credit notifications', error); }
  }, [addToast]);

  useEffect(() => {
    void loadCreditNotifications();
    const interval = setInterval(() => void loadCreditNotifications(), 15000);
    return () => clearInterval(interval);
  }, [loadCreditNotifications]);

  const sendAppMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sendingMessage) return;
    setSendingMessage(true); setMessageStatus('');
    try {
      const response = await fetch('/api/admin/notifications', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audience: messageAudience, title: messageTitle, message: messageBody }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Message failed.');
      setMessageBody(''); setMessageTitle(''); setMessageStatus('Message sent to the selected app audience.');
    } catch (error) { setMessageStatus(error instanceof Error ? error.message : 'Message failed.'); }
    finally { setSendingMessage(false); }
  };

  // ── fetchData – wrapped in useCallback so its identity is stable.
  // A ref is also kept so realtime callbacks always call the *current* version.
  const prevDeliveryIdsRef = useRef<Set<string>>(new Set());

  const fetchData = useCallback(async () => {
    try {
      const ts = Date.now(); // cache-bust: forces browser not to serve stale
      const [delRes, drvRes] = await Promise.all([
        fetch(`/api/deliveries?_t=${ts}`, { cache: 'no-store' }),
        fetch(`/api/drivers?_t=${ts}`, { cache: 'no-store' })
      ]);
      if (!delRes.ok || !drvRes.ok) throw new Error('Failed to fetch');
      const delData = await delRes.json();
      const drvData = await drvRes.json();

      if (Array.isArray(delData)) {
        const newIds = new Set(delData.map((d: Delivery) => d.id));
        if (prevDeliveryIdsRef.current.size > 0) {
          const newlyRequested = delData.filter((d: Delivery) => !prevDeliveryIdsRef.current.has(d.id));
          if (newlyRequested.length > 0) {
            setUnreadCount(prev => prev + newlyRequested.length);
            setNotifications(prev => {
              const next = [...newlyRequested, ...prev];
              const uniqueById = new Map<string, DeliveryNotification>();
              next.forEach(item => {
                if (!uniqueById.has(item.id)) uniqueById.set(item.id, item);
              });
              return Array.from(uniqueById.values()).slice(0, 30);
            });
            const newest = newlyRequested[0];
            const vehicle = newest.vehicle_category || 'motor/bike';
            addToast(`🚀 New ${vehicle} delivery requested by ${newest.customer_name || 'Customer'}!`);
          }
        }
        prevDeliveryIdsRef.current = newIds;
      }

      setDeliveries(Array.isArray(delData) ? delData : []);
      setDrivers(Array.isArray(drvData) ? drvData : []);
      setApiError(false);
    } catch (error) {
      console.error(error);
      setApiError(true);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  // Keep a ref so realtime callbacks always call the latest fetchData
  const fetchDataRef = useRef(fetchData);
  useEffect(() => { fetchDataRef.current = fetchData; }, [fetchData]);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);

  // ── Countdown ticker (every second) ──────────────────────────────────────
  useEffect(() => {
    const interval = setInterval(() => setTickKey(k => k + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  // ── Auto-revert timed-out assigned deliveries (check every 30s) ──────────
  const checkTimeouts = useCallback(async () => {
    const now = Date.now();
    const timedOut = deliveries.filter(d =>
      d.status === 'Assigned' &&
      d.assigned_at &&
      now >= (d.offer_expires_at ? new Date(d.offer_expires_at).getTime() : new Date(d.assigned_at).getTime() + ASSIGN_TIMEOUT_MS)
    );
    for (const d of timedOut) {
      try {
        await fetch(`/api/deliveries/${d.id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'Pending',
            cancelled_by: 'timeout',
            cancellation_reason: 'Driver did not accept within 2 minutes'
          })
        });
      } catch (e) {
        console.error('Failed to revert delivery', d.id, e);
      }
    }
    if (timedOut.length > 0) fetchDataRef.current();
  }, [deliveries]);

  useEffect(() => {
    const interval = setInterval(checkTimeouts, 30000);
    return () => clearInterval(interval);
  }, [checkTimeouts]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) return;
    setRealtimeState('reconnecting');
    const delay = Math.min(1000 * (2 ** reconnectAttemptRef.current), 10000);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      connectRealtimeRef.current();
    }, delay);
    reconnectAttemptRef.current += 1;
  }, []);

  const connectRealtime = useCallback(() => {
    clearReconnectTimer();
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }

    setRealtimeState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

    const channel = supabase
      .channel('deliveries-sync')
      .on('broadcast', { event: 'delivery_created' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'delivery_assigned' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'delivery_status_updated' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'driver_created' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'driver_updated' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'driver_deleted' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on('broadcast', { event: 'driver_location_updated' }, () => {
        setTimeout(() => fetchDataRef.current(), 100);
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'deliveries' },
        () => {
          setTimeout(() => fetchDataRef.current(), 300);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'drivers' },
        () => setTimeout(() => fetchDataRef.current(), 300)
      )
      .subscribe((status) => {
        console.log('[Admin Realtime]', status);
        if (status === 'SUBSCRIBED') {
          reconnectAttemptRef.current = 0;
          setRealtimeState('live');
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleReconnect();
        }
      });

    channelRef.current = channel;
  }, [clearReconnectTimer, scheduleReconnect]);

  const connectRealtimeRef = useRef(connectRealtime);
  useEffect(() => { connectRealtimeRef.current = connectRealtime; }, [connectRealtime]);

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      await resolveSupabaseClient();
      if (cancelled) return;
      fetchDataRef.current();
      connectRealtimeRef.current();
    };

    start();

    const handleOnline = () => {
      reconnectAttemptRef.current = 0;
      resolveSupabaseClient().finally(() => {
        connectRealtimeRef.current();
        fetchDataRef.current();
      });
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      clearReconnectTimer();
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      setRealtimeState('offline');
    };
  }, [clearReconnectTimer]);

  const pendingDrivers = drivers.filter(d => d.approval_status === 'Pending');
  const activeDrivers = drivers.filter(d => d.approval_status === 'Approved');
  const trackedDelivery = deliveries.find(d => d.id === modalConfig.mapData?.deliveryId);
  const trackedDriver = drivers.find(d => d.id === trackedDelivery?.driver_id);
  const assignableDrivers = activeDrivers.filter(d => d.is_active !== false);

  const handleLogout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  };

  // ── Driver actions ────────────────────────────────────────────────────────
  const approveDriver = (driver: Driver) => {
    setModalConfig({
      isOpen: true, type: 'confirm', title: 'Approve Driver',
      message: 'Approve this driver and add 2,000 ETB commission credit? They will also be notified by SMS.',
      onCancel: () => setModalConfig((prev) => ({ ...prev, isOpen: false })),
      onConfirm: async () => {
        setModalConfig((prev) => ({ ...prev, isOpen: false }));
        setDrivers(prev => prev.map(d => d.id === driver.id ? { ...d, approval_status: 'Approved' } : d));
        const res = await fetch(`/api/drivers/${driver.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approval_status: 'Approved' })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          setModalConfig({ isOpen: true, type: 'alert', title: 'Error', message: errData?.error || 'Failed to approve driver', onConfirm: () => setModalConfig((prev) => ({ ...prev, isOpen: false })) });
          fetchData();
        } else {
          if (driver.phone) {
            try {
              await fetch('/api/sms/send', { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: driver.phone, message: "Congratulations! Your driver account is approved. You have 2,000 ETB commission credit and can now log in." }) });
            } catch (e) { console.error("Failed to notify driver via SMS", e); }
          }
          fetchData();
        }
      }
    });
  };

  const rejectDriver = (id: string) => {
    setModalConfig({
      isOpen: true, type: 'confirm', title: 'Reject Driver',
      message: 'Are you sure you want to REJECT and DELETE this driver application?',
      onCancel: () => setModalConfig((prev) => ({ ...prev, isOpen: false })),
      onConfirm: async () => {
        setModalConfig((prev) => ({ ...prev, isOpen: false }));
        setDrivers(prev => prev.filter(d => d.id !== id));
        const res = await fetch(`/api/drivers/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          setModalConfig({ isOpen: true, type: 'alert', title: 'Failed to delete', message: errData?.error || 'Failed to delete driver', onConfirm: () => setModalConfig((prev) => ({ ...prev, isOpen: false })) });
          fetchData();
        }
      }
    });
  };

  const deleteDriver = (id: string) => {
    setModalConfig({
      isOpen: true, type: 'confirm', title: 'Delete Driver',
      message: 'Are you sure you want to completely DELETE this active driver?',
      onCancel: () => setModalConfig((prev) => ({ ...prev, isOpen: false })),
      onConfirm: async () => {
        setModalConfig((prev) => ({ ...prev, isOpen: false }));
        const res = await fetch(`/api/drivers/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          setModalConfig({ isOpen: true, type: 'alert', title: 'Failed to delete', message: errData?.error || 'Failed to delete driver', onConfirm: () => setModalConfig((prev) => ({ ...prev, isOpen: false })) });
        }
        fetchData();
      }
    });
  };

  const editDriver = (id: string) => {
    const driver = drivers.find((d) => d.id === id);
    if (!driver) return;
    setModalConfig({
      isOpen: true, type: 'prompt', title: 'Edit Driver',
      message: 'Update the driver details below:',
      fields: [
        { name: 'name', label: 'Driver Name', value: driver.name },
        { name: 'email', label: 'Driver Email', value: driver.email || '' },
        { name: 'phone', label: 'Driver Phone', value: driver.phone },
        { name: 'plate_number', label: 'Plate Number', value: driver.plate_number || '' }
      ],
      onCancel: () => setModalConfig((prev) => ({ ...prev, isOpen: false })),
      onConfirm: async (data) => {
        setModalConfig((prev) => ({ ...prev, isOpen: false }));
        if (!data) return;
        if (data.name && data.email && data.phone) {
          setDrivers((prev: Driver[]) => prev.map((d: Driver) => d.id === id ? { ...d, name: data.name, email: data.email, phone: data.phone, plate_number: data.plate_number } : d));
          await fetch(`/api/drivers/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: data.name, email: data.email, phone: data.phone, plate_number: data.plate_number })
          });
          fetchData();
        }
      }
    });
  };

  const toggleDriverActive = async (driver: Driver) => {
    const newActive = driver.is_active === false ? true : false;
    setDrivers(prev => prev.map(d => d.id === driver.id ? { ...d, is_active: newActive } : d));
    await fetch(`/api/drivers/${driver.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: newActive })
    });
  };

  // ── Delivery assignment ───────────────────────────────────────────────────
  const assignDriver = async (deliveryId: string, driverId: string) => {
    const response = await fetch(`/api/deliveries/${deliveryId}/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver_id: driverId })
    });
    if (!response.ok) {
      const result = await response.json();
      setModalConfig({isOpen:true,type:'alert',title:'Could not assign delivery',message:result.error || 'Please refresh and retry.',onConfirm:() => setModalConfig(prev => ({...prev,isOpen:false}))});
      return;
    }
    setAssigningDelivery(null);
    fetchData();
  };

  // ── Date-filtered stats ───────────────────────────────────────────────────
  const filteredDeliveries = filterByDate(deliveries, dateRange);
  const isCancelledRecord = (d: Delivery) =>
    d.status === 'Cancelled' ||
    (d.status === 'Pending' && (!!d.cancelled_by || !!d.cancellation_reason));
  const displayedDeliveries = filteredDeliveries.filter(d =>
    filterStatus === "All"
      ? true
      : filterStatus === "Cancelled"
        ? isCancelledRecord(d)
        : d.status === filterStatus
  );

  // ── Analytics data ────────────────────────────────────────────────────────
  const uniqueCustomers = new Set(deliveries.map(d => d.customer_phone)).size;
  const deliveryTrend = getLast7Days(deliveries);
  const maxTrendCount = Math.max(...deliveryTrend.map(d => d.count), 1);
  const completionRate = deliveries.length > 0
    ? Math.round((deliveries.filter(d => d.status === 'Delivered').length / deliveries.length) * 100)
    : 0;

  // ── Revenue analytics ────────────────────────────────────────────────────
  const calcRevenue = (dels: Delivery[]) =>
    dels
      .filter(d => d.status === 'Delivered')
      .reduce((sum, d) => sum + (parseFloat(d.delivery_fee ?? '0') || 0), 0);

  const now = new Date();
  const todayRevenue = calcRevenue(
    deliveries.filter(d => new Date(d.created_at).toDateString() === now.toDateString())
  );
  const monthRevenue = calcRevenue(
    deliveries.filter(d => {
      const dt = new Date(d.created_at);
      return dt.getMonth() === now.getMonth() && dt.getFullYear() === now.getFullYear();
    })
  );
  const yearRevenue = calcRevenue(
    deliveries.filter(d => new Date(d.created_at).getFullYear() === now.getFullYear())
  );
  const totalRevenue = calcRevenue(deliveries);

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen bg-neutral-50 text-neutral-900 font-sans relative">
      <NetworkStatus apiError={apiError} />

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-neutral-900/50 backdrop-blur-sm z-30 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Persistent Sidebar */}
      <aside className={`fixed md:static inset-y-0 left-0 w-64 bg-neutral-900 text-white flex flex-col shadow-2xl z-40 transform transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
        <div className="p-6 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-xl flex items-center justify-center overflow-hidden shadow-lg shadow-blue-500/30">
              <Image src="/favlogo1.png" alt="MotoBike Logo" width={40} height={40} className="object-cover" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight leading-tight">MotoBike</h1>
              <p className="text-xs text-neutral-500 font-medium">Admin Panel</p>
            </div>
          </div>
          <button className="md:hidden text-neutral-400 hover:text-white" onClick={() => setSidebarOpen(false)}>
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <nav className="flex-1 px-4 space-y-1.5 mt-2">
          {([
            { key: 'deliveries', label: 'Deliveries', icon: <Package className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'map', label: 'Live Map', icon: <MapPinned className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'locations', label: 'Locations', icon: <MapPinned className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'finance', label: 'Wallet & Commission', icon: <Wallet className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'drivers', label: 'Drivers', icon: <Users className="h-5 w-5 shrink-0" strokeWidth={2.25} />, badge: activeDrivers.length },
            { key: 'analytics', label: 'Analytics', icon: <BarChart3 className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'deals', label: 'Deals', icon: <BadgePercent className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'food', label: 'Food Market', icon: <Store className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'versions', label: 'App Versions', icon: <Smartphone className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
            { key: 'backend', label: 'Backend', icon: <ServerCog className="h-5 w-5 shrink-0" strokeWidth={2.25} /> },
          ] as const).map(tab => (
            <button
              key={tab.key}
              onClick={() => { setActiveTab(tab.key); setSidebarOpen(false); }}
              className={`w-full flex justify-between items-center px-4 py-3 rounded-xl transition-all ${activeTab === tab.key ? 'bg-blue-600 font-bold shadow-md' : 'text-neutral-400 hover:bg-neutral-800 hover:text-white'}`}
            >
              <div className="flex items-center space-x-3">
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
              </div>
              {'badge' in tab && (
                <span className="bg-neutral-700 text-xs px-2 py-0.5 rounded-full">{tab.badge}</span>
              )}
            </button>
          ))}

          <button
            onClick={() => { setActiveTab('pending'); setSidebarOpen(false); }}
            className={`w-full flex justify-between items-center px-4 py-3 rounded-xl transition-all ${activeTab === 'pending' ? 'bg-amber-500 font-bold shadow-md text-white' : 'text-neutral-400 hover:bg-neutral-800 hover:text-white'}`}
          >
            <div className="flex items-center space-x-3">
              <Hourglass className="h-5 w-5 shrink-0" strokeWidth={2.25} />
              <span>Approvals</span>
            </div>
            {pendingDrivers.length > 0 && (
              <span className="bg-amber-500 text-white text-xs font-bold px-2 py-0.5 rounded-full animate-pulse">{pendingDrivers.length}</span>
            )}
          </button>
        </nav>

        <div className="p-4 border-t border-neutral-800">
          <button onClick={handleLogout} className="w-full flex items-center space-x-3 px-4 py-3 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-xl transition-all">
            <LogOut className="h-5 w-5 shrink-0" strokeWidth={2.25} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden bg-neutral-100 relative min-w-0">
        {/* Header */}
        <header className="bg-white px-6 md:px-8 py-5 border-b border-neutral-200 flex justify-between items-center shadow-sm z-10 sticky top-0">
          <div className="flex items-center space-x-4">
            <button className="md:hidden text-neutral-500 hover:text-neutral-900 p-1" onClick={() => setSidebarOpen(true)}>
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            <h2 className="text-xl md:text-2xl font-extrabold text-neutral-800 capitalize truncate">
              {activeTab === 'pending' ? 'Pending Approvals' : activeTab === 'map' ? 'Live Driver Map' : activeTab === 'locations' ? 'Addis Locations' : activeTab === 'versions' ? 'App Versions' : activeTab === 'food' ? 'Food Marketplace' : activeTab === 'deals' ? 'Deals' : activeTab}
            </h2>
          </div>
          <div className="flex items-center space-x-4 flex-shrink-0">
            <button 
              onClick={() => {
                setUnreadCount(0);
                setNotificationsOpen(true);
                setCreditNotifications(previous => previous.map(row => ({ ...row, read_at: row.read_at ?? new Date().toISOString() })));
                void fetch('/api/admin/notifications', { method: 'PATCH' });
              }}
              className="relative p-2 text-neutral-500 hover:text-blue-600 transition-colors bg-neutral-50 hover:bg-blue-50 rounded-full"
              title="Notifications"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
              {unreadCount + creditNotifications.filter(row => !row.read_at).length > 0 && (
                <span className="absolute top-0 right-0 inline-flex items-center justify-center w-5 h-5 text-[10px] font-bold text-white bg-red-500 rounded-full shadow-sm animate-[bounce_1s_infinite]">
                  {unreadCount + creditNotifications.filter(row => !row.read_at).length}
                </span>
              )}
            </button>
            <div className="flex items-center space-x-2 bg-neutral-50 py-1.5 px-3 rounded-full border border-neutral-100">
              <span className={`w-2.5 h-2.5 rounded-full shadow-[0_0_8px_rgba(34,197,94,0.6)] ${realtimeState === 'live' ? 'bg-green-500 animate-pulse' : realtimeState === 'reconnecting' || realtimeState === 'connecting' ? 'bg-amber-500 animate-pulse' : 'bg-neutral-400'}`}></span>
              <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest leading-none">
                {realtimeState === 'live' ? 'Live Sync' : realtimeState === 'reconnecting' ? 'Reconnecting' : realtimeState === 'connecting' ? 'Connecting' : 'Offline'}
              </span>
            </div>
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 overflow-auto p-4 md:p-8 relative">
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
            </div>
          ) : (
            <div className="max-w-6xl mx-auto">

              {/* ── DELIVERIES TAB ──────────────────────────────────────── */}
              {activeTab === 'deliveries' && (
                <div className="space-y-6">
                  <NewDeliveryForm onCreated={delivery => {
                    setDeliveries(previous => [delivery, ...previous.filter(item => item.id !== delivery.id)]);
                    setDateRange('today');
                    setFilterStatus('Pending');
                    void fetchData();
                  }} />
                  {/* Filters row */}
                  <div className="flex flex-wrap gap-3 items-center justify-between">
                    <div className="flex gap-2 flex-wrap">
                      {(['today', 'week', 'month', 'all'] as DateRange[]).map(r => (
                        <button
                          key={r}
                          onClick={() => setDateRange(r)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${dateRange === r ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-neutral-500 border border-neutral-200 hover:border-blue-400'}`}
                        >
                          {r === 'today' ? 'Today' : r === 'week' ? 'This Week' : r === 'month' ? 'This Month' : 'All Time'}
                        </button>
                      ))}
                    </div>
                    <select
                      className="block rounded-xl border-neutral-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm font-medium py-2 pl-3 pr-10 text-neutral-700 bg-white border"
                      value={filterStatus}
                      onChange={(e) => setFilterStatus(e.target.value)}
                    >
                      <option value="All">All Statuses</option>
                      <option value="Pending">Pending</option>
                      <option value="Assigned">Assigned</option>
                      <option value="Accepted">Accepted</option>
                      <option value="Picked Up">Picked Up</option>
                      <option value="Delivered">Delivered</option>
                      <option value="Cancelled">Cancelled/Rejected</option>
                    </select>
                  </div>

                  {/* Stats cards */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100 flex items-center">
                      <div className="h-11 w-11 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center text-xl mr-3">📦</div>
                      <div>
                        <p className="text-xs text-neutral-500 font-medium">Total</p>
                        <p className="text-2xl font-extrabold">{filteredDeliveries.length}</p>
                      </div>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100 flex items-center">
                      <div className="h-11 w-11 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center text-xl mr-3">⏳</div>
                      <div>
                        <p className="text-xs text-neutral-500 font-medium">Pending</p>
                        <p className="text-2xl font-extrabold">{filteredDeliveries.filter(d => d.status === 'Pending').length}</p>
                      </div>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100 flex items-center">
                      <div className="h-11 w-11 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center text-xl mr-3">🏁</div>
                      <div>
                        <p className="text-xs text-neutral-500 font-medium">Completed</p>
                        <p className="text-2xl font-extrabold">{filteredDeliveries.filter(d => d.status === 'Delivered').length}</p>
                      </div>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100 flex items-center">
                      <div className="h-11 w-11 bg-indigo-50 text-indigo-600 rounded-full flex items-center justify-center text-xl mr-3">👤</div>
                      <div>
                        <p className="text-xs text-neutral-500 font-medium">Drivers</p>
                        <p className="text-2xl font-extrabold">{activeDrivers.length}</p>
                      </div>
                    </div>
                  </div>

                  {/* Delivery cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {displayedDeliveries.length === 0 && (
                      <div className="col-span-full py-12 text-center text-neutral-500 font-medium bg-white rounded-2xl border border-neutral-200">No deliveries found.</div>
                    )}
                    {displayedDeliveries.map(d => {
                      const secsLeft = d.status === 'Assigned' ? getSecondsLeft(d.assigned_at, d.offer_expires_at) : 0;
                      const isTimingOut = d.status === 'Assigned' && secsLeft > 0 && secsLeft < 60;
                      const showCancellationNotice = shouldShowCancellationNotice(d);
                      const foodDelivery = isFoodDelivery(d);
                      const pickup = pickupParts(d);
                      return (
                        <div key={d.id} className={`rounded-2xl border shadow-sm p-5 flex flex-col relative group hover:shadow-md transition-shadow ${foodDelivery ? 'bg-orange-50/50 border-orange-200' : 'bg-white'} ${isTimingOut ? 'border-amber-300' : foodDelivery ? 'border-orange-200' : 'border-neutral-200'}`}>
                          <div className="flex justify-between items-start mb-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-extrabold text-neutral-900">{d.customer_name}</h3>
                                {foodDelivery && (
                                  <span className="rounded-full bg-orange-100 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-orange-700">Food order</span>
                                )}
                              </div>
                              <p className="text-neutral-500 text-sm font-medium">{d.customer_phone}</p>
                              <p className="text-neutral-400 text-xs font-medium mt-0.5">
                                Requested: {new Date(d.created_at).toLocaleString('en-US', { hour: 'numeric', minute: 'numeric', hour12: true, month: 'short', day: 'numeric' })}
                              </p>
                            </div>
                            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap
                              ${d.status === 'Pending' ? 'bg-amber-100 text-amber-800' : ''}
                              ${d.status === 'Assigned' ? 'bg-blue-100 text-blue-800' : ''}
                              ${d.status === 'Accepted' ? 'bg-teal-100 text-teal-800' : ''}
                              ${d.status === 'Picked Up' ? 'bg-indigo-100 text-indigo-800' : ''}
                              ${d.status === 'Delivered' ? 'bg-emerald-100 text-emerald-800' : ''}
                              ${d.status === 'Cancelled' ? 'bg-red-100 text-red-800' : ''}
                            `}>
                              {d.status === 'Pending' ? '⏳ Pending' : d.status}
                            </span>
                          </div>

                          {/* Countdown timer */}
                          {d.status === 'Assigned' && d.assigned_at && (
                            <div className={`mb-3 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center space-x-2 ${secsLeft === 0 ? 'bg-red-50 text-red-600' : secsLeft < 60 ? 'bg-amber-50 text-amber-700 animate-pulse' : 'bg-blue-50 text-blue-600'}`}>
                              <span>⏱️</span>
                              <span>{secsLeft === 0 ? 'Reverting...' : `Driver accepts in: ${secsLeft >= 3600 ? `${Math.floor(secsLeft / 3600)}:` : ''}${String(Math.floor(secsLeft / 60) % 60).padStart(2, '0')}:${String(secsLeft % 60).padStart(2, '0')}`}</span>
                            </div>
                          )}

                          {/* Cancellation info */}
                          {showCancellationNotice && (
                            <div className="mb-3 px-3 py-1.5 bg-red-50 rounded-lg text-xs text-red-600 font-medium">
                              ⚠️ {d.cancelled_by === 'driver_reject' ? 'Driver rejected' : d.cancelled_by === 'timeout' ? 'Timed out (no accept)' : 'Cancelled'}{d.cancellation_reason ? ` — ${d.cancellation_reason}` : ''}
                            </div>
                          )}

                          <div className="flex-1 space-y-2 mb-4">
                            {foodDelivery ? (
                              <div className="space-y-3">
                                <div className="rounded-2xl border border-orange-100 bg-white p-3">
                                  <p className="text-[10px] uppercase font-extrabold tracking-wide text-orange-500">Food item</p>
                                  <p className="mt-1 text-lg font-extrabold text-neutral-900 line-clamp-2">{foodItemName(d)}</p>
                                </div>
                                <div className="grid grid-cols-1 gap-2">
                                  <div className="rounded-xl bg-white p-3 border border-orange-100">
                                    <p className="text-[10px] uppercase font-bold text-neutral-400">Restaurant / pickup</p>
                                    <p className="mt-1 text-sm font-extrabold text-neutral-800 line-clamp-2">{pickup.place}</p>
                                    {pickup.phone && <p className="mt-1 text-xs font-bold text-neutral-500">Seller phone: {pickup.phone}</p>}
                                    {pickup.address && <p className="mt-1 text-xs font-bold text-neutral-600 line-clamp-2">Pickup address: {pickup.address}</p>}
                                    <p className="mt-1 text-[11px] font-semibold text-neutral-400">Map point: {coordinateLabel(d.pickup_lat, d.pickup_lng)}</p>
                                  </div>
                                  <div className="rounded-xl bg-white p-3 border border-orange-100">
                                    <p className="text-[10px] uppercase font-bold text-neutral-400">Customer dropoff</p>
                                    <p className="mt-1 text-sm font-extrabold text-neutral-800 line-clamp-2">{d.dropoff_location}</p>
                                  </div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div className="bg-white p-2.5 rounded-lg border border-orange-100">
                                    <p className="text-[10px] uppercase font-bold text-neutral-400">Vehicle</p>
                                    <p className="text-xs font-bold text-neutral-700 truncate">{d.vehicle_category === 'Motor' ? 'Motorbike' : 'Bike'}</p>
                                  </div>
                                  <div className="bg-white p-2.5 rounded-lg border border-orange-100">
                                    <p className="text-[10px] uppercase font-bold text-neutral-400">Delivery fee</p>
                                    <p className="text-xs font-bold text-orange-700 truncate">{d.delivery_fee ? `${d.delivery_fee} Br` : 'Set after review'}</p>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                            <div className="flex items-start bg-neutral-50 p-2.5 rounded-xl">
                              <span className="text-blue-500 mr-2 flex-shrink-0">🟢</span>
                              <span className="text-sm font-medium text-neutral-800 line-clamp-2">{d.pickup_location}</span>
                            </div>
                            <div className="flex items-start bg-neutral-50 p-2.5 rounded-xl">
                              <span className="text-red-500 mr-2 flex-shrink-0">📍</span>
                              <span className="text-sm font-medium text-neutral-800 line-clamp-2">{d.dropoff_location}</span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 mt-2">
                              <div className="bg-blue-50/50 p-2 rounded-lg">
                                <p className="text-[10px] uppercase font-bold text-neutral-400">Item</p>
                                <p className="text-xs font-bold text-neutral-700 truncate">{d.package_type}</p>
                              </div>
                              <div className="bg-emerald-50/50 p-2 rounded-lg">
                                <p className="text-[10px] uppercase font-bold text-neutral-400">Vehicle</p>
                                <p className="text-xs font-bold text-neutral-700 truncate">{d.vehicle_category === 'Motor' ? '🏍️ Motor' : '🚲 Bike'}</p>
                              </div>
                              <div className="bg-amber-50/50 p-2 rounded-lg">
                                <p className="text-[10px] uppercase font-bold text-neutral-400">Fee</p>
                                <p className="text-xs font-bold text-amber-700 truncate">{d.delivery_fee ? `${d.delivery_fee} Br` : '—'}</p>
                              </div>
                            </div>
                              </>
                            )}
                          </div>

                          <div className="mt-auto pt-3 border-t border-neutral-100">
                            {d.status === 'Pending' ? (
                              <div className="space-y-2">
                                <button onClick={() => setActiveTab('finance')} className="w-full rounded-lg bg-emerald-50 py-2 text-xs font-bold text-emerald-700">Set delivery fee & payment collection</button>
                                <select
                                  className="block w-full text-sm rounded-xl border-neutral-200 bg-neutral-50 focus:ring-blue-500 focus:border-blue-500 font-medium py-2.5 border"
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      const driverId = e.target.value;
                                      e.target.value = '';
                                      void assignDriver(d.id, driverId);
                                      // NOTE: do NOT switch tabs here — switching tabs unmounts this
                                      // card which causes the dropdown to vanish before selection registers.
                                    }
                                  }}
                                  defaultValue=""
                                >
                                  <option value="" disabled>Assign Driver...</option>
                                  {assignableDrivers.map(drv => (
                                    <option key={drv.id} value={drv.id}>
                                      {drv.name} ({drv.vehicle_type || 'Bike'} - {drv.status === 'Online' && !drv.availability_paused ? 'Online' : 'Offline'}, GPS {gpsQuality(drv)})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  onClick={() => { setAssigningDelivery(d); setActiveTab('map'); }}
                                  className="w-full text-xs font-bold text-blue-600 hover:text-blue-700 py-1.5 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
                                >
                                  🗺️ View Map to Find Nearest Driver
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between p-2.5 bg-neutral-50 rounded-xl">
                                <p className="text-xs font-bold text-neutral-400 uppercase tracking-wide">Driver</p>
                                <p className="font-bold text-neutral-800 text-sm flex items-center">
                                  <span className="mr-1.5">{d.driver?.vehicle_type === 'Motor' ? '🏍️' : '🚲'}</span>
                                  {d.driver?.name || 'Unassigned'}
                                </p>
                              </div>
                            )}

                            {['Assigned', 'Accepted', 'Picked Up'].includes(d.status) && (
                              <button
                                className="w-full mt-2.5 flex items-center justify-center space-x-2 bg-neutral-900 text-white py-2.5 rounded-xl text-sm font-bold shadow-sm hover:bg-black transition-colors"
                                onClick={() => setModalConfig({
                                  isOpen: true, type: 'map', title: `Track: ${d.customer_name}`, message: '',
                                  mapData: { deliveryId: d.id, driverLat: d.driver?.current_lat, driverLng: d.driver?.current_lng, pickupLat: d.pickup_lat, pickupLng: d.pickup_lng, dropoffLat: d.dropoff_lat, dropoffLng: d.dropoff_lng },
                                  onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
                                })}
                              >
                                <span>🗺️</span>
                                <span>Live Tracking</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ── MAP TAB ─────────────────────────────────────────────── */}
              {activeTab === 'map' && (
                <div className="space-y-4">
                  {assigningDelivery && (
                    <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-start justify-between">
                      <div>
                        <p className="font-bold text-blue-800 text-sm">📦 Assigning delivery for: <span className="font-extrabold">{assigningDelivery.customer_name}</span></p>
                        <p className="text-xs text-blue-600 mt-0.5">Pickup: {assigningDelivery.pickup_location}</p>
                        {isFoodDelivery(assigningDelivery) && (
                          <p className="text-xs text-blue-600 mt-0.5">Food: {foodItemName(assigningDelivery)} - Dropoff: {assigningDelivery.dropoff_location}</p>
                        )}
                        <p className="text-xs text-blue-500 mt-0.5">Select the driver closest to the pickup pin on the map.</p>
                      </div>
                      <button onClick={() => setAssigningDelivery(null)} className="text-blue-400 hover:text-blue-700 font-bold text-xs px-3 py-1 rounded-lg hover:bg-blue-100 transition-colors flex-shrink-0 ml-3">
                        Clear
                      </button>
                    </div>
                  )}

                  <div className="bg-white rounded-2xl shadow-sm border border-neutral-200 overflow-hidden" style={{ height: 'calc(100vh - 280px)', minHeight: '400px' }}>
                    <AllDriversMap
                      drivers={activeDrivers}
                      pickupLat={assigningDelivery?.pickup_lat}
                      pickupLng={assigningDelivery?.pickup_lng}
                      pickupLabel={assigningDelivery?.pickup_location}
                    />
                  </div>
                </div>
              )}

              {/* ── DRIVERS TAB ─────────────────────────────────────────── */}
              {activeTab === 'drivers' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-extrabold text-neutral-800 text-lg">Active Drivers <span className="text-neutral-400 font-medium text-base ml-2">({activeDrivers.length} total)</span></h3>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {activeDrivers.map(drv => (
                      <div key={drv.id} className={`bg-white rounded-2xl shadow-sm border p-5 flex flex-col relative overflow-hidden group ${drv.is_active === false ? 'border-neutral-300 opacity-70' : 'border-neutral-200'}`}>
                        <div className="absolute top-0 right-0 p-4 flex items-center space-x-2">
                          <span className={`inline-block w-2.5 h-2.5 rounded-full shadow-inner ${drv.status === 'Online' ? 'bg-emerald-500 shadow-emerald-500/50' : 'bg-neutral-300'}`}></span>
                        </div>

                        <div className="h-14 w-14 bg-gradient-to-br from-blue-50 to-blue-100 text-blue-600 rounded-full flex items-center justify-center text-2xl font-bold mb-3">
                          {drv.name.charAt(0)}
                        </div>
                        <h3 className="text-lg font-extrabold text-neutral-900 truncate">{drv.name}</h3>
                        <p className="text-neutral-500 font-medium mt-0.5 truncate text-sm">{drv.email || 'No email'}</p>
                        <p className="text-neutral-500 font-medium mt-0.5 truncate text-sm">{drv.phone}</p>
                        <p className="text-neutral-400 text-xs mt-0.5 truncate">{drv.telegram_username || drv.telegram_id || 'No Telegram'}</p>
                        <div className="flex items-center space-x-2 mt-2">
                          <span className="text-neutral-600 font-bold text-xs">Plate: {drv.plate_number || 'N/A'}</span>
                          <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-lg ${drv.vehicle_type === 'Motor' ? 'bg-amber-100 text-amber-700' : 'bg-indigo-100 text-indigo-700'}`}>
                            {drv.vehicle_type === 'Motor' ? '🏍️ Motor' : '🚲 Bike'}
                          </span>
                        </div>

                        <div className="mt-3 flex space-x-2">
                          <button onClick={() => editDriver(drv.id)} className="flex-1 px-2 py-1.5 bg-neutral-100 text-neutral-600 font-bold text-xs rounded-lg hover:bg-neutral-200 transition-colors">Edit</button>
                          {drv.personal_id_url && (
                            <a href={drv.personal_id_url} target="_blank" rel="noopener noreferrer" className="flex-1 px-2 py-1.5 bg-blue-50 text-blue-600 font-bold text-xs rounded-lg text-center hover:bg-blue-100 transition-colors">View ID</a>
                          )}
                          <button onClick={() => deleteDriver(drv.id)} className="flex-1 px-2 py-1.5 bg-red-50 text-red-600 font-bold text-xs rounded-lg hover:bg-red-100 transition-colors">Delete</button>
                        </div>

                        <div className="mt-3 pt-3 border-t border-neutral-100 flex justify-between items-center">
                          <div>
                            <p className="text-xs font-bold text-neutral-500">Connection</p>
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full mt-0.5 inline-block ${drv.status === 'Online' ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-600'}`}>{drv.status}</span>
                          </div>
                          <div className="text-right">
                            <p className="text-xs font-bold text-neutral-500 mb-1">Active</p>
                            <button
                              onClick={() => toggleDriverActive(drv)}
                              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${drv.is_active !== false ? 'bg-emerald-500' : 'bg-neutral-300'}`}
                            >
                              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm ${drv.is_active !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {activeDrivers.length === 0 && (
                      <div className="col-span-full bg-white p-12 text-center rounded-2xl border border-dashed border-neutral-300 text-neutral-500 font-medium">No approved drivers yet.</div>
                    )}
                  </div>
                </div>
              )}

              {/* ── ANALYTICS TAB ───────────────────────────────────────── */}
              {activeTab === 'analytics' && (
                <div className="space-y-6">
                  {/* Revenue cards */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-5 rounded-2xl shadow-md text-white">
                      <div className="text-2xl mb-2">📅</div>
                      <p className="text-xs font-bold uppercase tracking-wide text-emerald-100">Today&apos;s Revenue</p>
                      <p className="text-2xl font-extrabold mt-1">{todayRevenue.toLocaleString()} <span className="text-sm font-bold opacity-80">Birr</span></p>
                      <p className="text-xs text-emerald-100 mt-1">{deliveries.filter(d => d.status === 'Delivered' && new Date(d.created_at).toDateString() === now.toDateString()).length} deliveries</p>
                    </div>
                    <div className="bg-gradient-to-br from-blue-500 to-indigo-600 p-5 rounded-2xl shadow-md text-white">
                      <div className="text-2xl mb-2">📆</div>
                      <p className="text-xs font-bold uppercase tracking-wide text-blue-100">This Month</p>
                      <p className="text-2xl font-extrabold mt-1">{monthRevenue.toLocaleString()} <span className="text-sm font-bold opacity-80">Birr</span></p>
                      <p className="text-xs text-blue-100 mt-1">{now.toLocaleString('en-US', { month: 'long' })}</p>
                    </div>
                    <div className="bg-gradient-to-br from-violet-500 to-purple-700 p-5 rounded-2xl shadow-md text-white">
                      <div className="text-2xl mb-2">🗓️</div>
                      <p className="text-xs font-bold uppercase tracking-wide text-violet-100">This Year</p>
                      <p className="text-2xl font-extrabold mt-1">{yearRevenue.toLocaleString()} <span className="text-sm font-bold opacity-80">Birr</span></p>
                      <p className="text-xs text-violet-100 mt-1">{now.getFullYear()}</p>
                    </div>
                    <div className="bg-gradient-to-br from-amber-400 to-orange-500 p-5 rounded-2xl shadow-md text-white">
                      <div className="text-2xl mb-2">💰</div>
                      <p className="text-xs font-bold uppercase tracking-wide text-amber-100">All-Time Revenue</p>
                      <p className="text-2xl font-extrabold mt-1">{totalRevenue.toLocaleString()} <span className="text-sm font-bold opacity-80">Birr</span></p>
                      <p className="text-xs text-amber-100 mt-1">{deliveries.filter(d => d.status === 'Delivered').length} completed orders</p>
                    </div>
                  </div>

                  {/* Top stat cards */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100">
                      <div className="h-10 w-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center text-lg mb-3">👤</div>
                      <p className="text-xs text-neutral-500 font-medium uppercase tracking-wide">Total Drivers</p>
                      <p className="text-3xl font-extrabold text-neutral-900 mt-1">{activeDrivers.length}</p>
                      <p className="text-xs text-neutral-400 mt-1">{activeDrivers.filter(d => d.is_active !== false).length} active · {activeDrivers.filter(d => d.is_active === false).length} inactive</p>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100">
                      <div className="h-10 w-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center text-lg mb-3">🟢</div>
                      <p className="text-xs text-neutral-500 font-medium uppercase tracking-wide">Online Now</p>
                      <p className="text-3xl font-extrabold text-neutral-900 mt-1">{activeDrivers.filter(d => d.status === 'Online').length}</p>
                      <p className="text-xs text-neutral-400 mt-1">of {activeDrivers.length} drivers</p>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100">
                      <div className="h-10 w-10 bg-violet-50 text-violet-600 rounded-xl flex items-center justify-center text-lg mb-3">📱</div>
                      <p className="text-xs text-neutral-500 font-medium uppercase tracking-wide">Platform Users</p>
                      <p className="text-3xl font-extrabold text-neutral-900 mt-1">{uniqueCustomers}</p>
                      <p className="text-xs text-neutral-400 mt-1">unique customers</p>
                    </div>
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-neutral-100">
                      <div className="h-10 w-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center text-lg mb-3">📊</div>
                      <p className="text-xs text-neutral-500 font-medium uppercase tracking-wide">Completion Rate</p>
                      <p className="text-3xl font-extrabold text-neutral-900 mt-1">{completionRate}%</p>
                      <p className="text-xs text-neutral-400 mt-1">{deliveries.filter(d => d.status === 'Delivered').length} of {deliveries.length} deliveries</p>
                    </div>
                  </div>

                  {/* Delivery Volume Chart (last 7 days) */}
                  <div className="bg-white p-6 rounded-2xl shadow-sm border border-neutral-100">
                    <h3 className="font-extrabold text-neutral-800 mb-1">Delivery Volume — Last 7 Days</h3>
                    <p className="text-xs text-neutral-400 mb-6">Total delivery requests per day</p>
                    <div className="flex items-end space-x-3 h-40">
                      {deliveryTrend.map((day, idx) => (
                        <div key={idx} className="flex-1 flex flex-col items-center">
                          <span className="text-xs font-bold text-neutral-500 mb-1">{day.count || ''}</span>
                          <div
                            className="w-full rounded-t-lg bg-gradient-to-t from-blue-600 to-blue-400 transition-all duration-500"
                            style={{ height: `${day.count === 0 ? 4 : Math.max(8, (day.count / maxTrendCount) * 128)}px`, minHeight: '4px' }}
                          />
                          <span className="text-[10px] font-bold text-neutral-400 mt-2">{day.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Breakdown table */}
                  <div className="bg-white p-6 rounded-2xl shadow-sm border border-neutral-100">
                    <h3 className="font-extrabold text-neutral-800 mb-4">All-Time Delivery Breakdown</h3>
                    <div className="space-y-3">
                      {[
                        { label: 'Pending', count: deliveries.filter(d => d.status === 'Pending').length, color: 'bg-amber-400' },
                        { label: 'Assigned', count: deliveries.filter(d => d.status === 'Assigned').length, color: 'bg-blue-400' },
                        { label: 'Picked Up', count: deliveries.filter(d => d.status === 'Picked Up').length, color: 'bg-indigo-400' },
                        { label: 'Delivered', count: deliveries.filter(d => d.status === 'Delivered').length, color: 'bg-emerald-400' },
                        { label: 'Cancelled', count: deliveries.filter(isCancelledRecord).length, color: 'bg-red-400' },
                      ].map(item => (
                        <div key={item.label} className="flex items-center space-x-3">
                          <span className="text-xs font-bold text-neutral-600 w-20 flex-shrink-0">{item.label}</span>
                          <div className="flex-1 bg-neutral-100 rounded-full h-2.5">
                            <div
                              className={`${item.color} h-2.5 rounded-full transition-all duration-700`}
                              style={{ width: deliveries.length > 0 ? `${(item.count / deliveries.length) * 100}%` : '0%' }}
                            />
                          </div>
                          <span className="text-xs font-extrabold text-neutral-700 w-8 text-right">{item.count}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ── PENDING APPROVALS TAB ───────────────────────────────── */}
              {activeTab === 'pending' && (
                <div className="mx-auto max-w-7xl space-y-4">
                  {pendingDrivers.length > 0 && (
                    <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
                      <div className="flex flex-col gap-1 border-b border-neutral-100 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <h3 className="text-lg font-extrabold text-neutral-900">Pending driver details</h3>
                          <p className="text-xs font-semibold text-neutral-500">Review the full submitted profile before approving.</p>
                        </div>
                        <span className="text-xs font-extrabold uppercase tracking-wide text-amber-600">{pendingDrivers.length} pending</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-neutral-100 text-left text-sm">
                          <thead className="bg-neutral-50 text-[11px] font-extrabold uppercase tracking-wide text-neutral-500">
                            <tr>
                              <th className="px-4 py-3">Driver</th>
                              <th className="px-4 py-3">Contact</th>
                              <th className="px-4 py-3">Telegram</th>
                              <th className="px-4 py-3">Vehicle / licence</th>
                              <th className="px-4 py-3">Documents</th>
                              <th className="px-4 py-3">Status</th>
                              <th className="px-4 py-3">Submitted</th>
                              <th className="px-4 py-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-100">
                            {pendingDrivers.map((drv) => {
                              const licenseUrl = driverLicenseUrl(drv);
                              return (
                                <tr key={drv.id} className="align-top hover:bg-neutral-50/70">
                                  <td className="px-4 py-4">
                                    <p className="font-extrabold text-neutral-900">{valueText(drv.name)}</p>
                                    <p className="mt-1 max-w-[180px] truncate text-[11px] font-semibold text-neutral-400">ID: {drv.id}</p>
                                  </td>
                                  <td className="px-4 py-4">
                                    <p className="font-bold text-neutral-800">{valueText(drv.email)}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">{valueText(drv.phone)}</p>
                                  </td>
                                  <td className="px-4 py-4">
                                    <p className="font-bold text-neutral-800">{valueText(drv.telegram_username)}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">Chat ID: {valueText(drv.telegram_id)}</p>
                                  </td>
                                  <td className="px-4 py-4">
                                    <p className="font-bold text-neutral-800">{valueText(drv.vehicle_type, 'Bike')}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">Plate: {valueText(drv.plate_number)}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">Licence: {driverLicenseNumber(drv)}</p>
                                  </td>
                                  <td className="px-4 py-4">
                                    <div className="flex min-w-[120px] flex-col gap-2">
                                      {drv.personal_id_url ? (
                                        <a href={drv.personal_id_url} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-blue-50 px-3 py-1.5 text-center text-xs font-extrabold text-blue-600 transition-colors hover:bg-blue-100">View ID</a>
                                      ) : (
                                        <span className="rounded-lg bg-neutral-100 px-3 py-1.5 text-center text-xs font-extrabold text-neutral-400">No ID</span>
                                      )}
                                      {licenseUrl ? (
                                        <a href={licenseUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-amber-50 px-3 py-1.5 text-center text-xs font-extrabold text-amber-700 transition-colors hover:bg-amber-100">View licence</a>
                                      ) : (
                                        <span className="rounded-lg bg-neutral-100 px-3 py-1.5 text-center text-xs font-extrabold text-neutral-400">No licence file</span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-4 py-4">
                                    <p className="font-bold text-amber-700">{valueText(drv.approval_status, 'Pending')}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">Work: {valueText(drv.status, 'Offline')}</p>
                                    <p className="mt-1 text-xs font-semibold text-neutral-500">Account: {drv.is_active === false ? 'Inactive' : 'Active'}</p>
                                    <p className="mt-1 max-w-[160px] text-xs font-semibold text-neutral-500">Location: {coordinateLabel(drv.current_lat ?? undefined, drv.current_lng ?? undefined)}</p>
                                  </td>
                                  <td className="px-4 py-4 text-xs font-bold text-neutral-500">{formatDate(drv.created_at)}</td>
                                  <td className="px-4 py-4">
                                    <div className="flex justify-end gap-2">
                                      <button onClick={() => rejectDriver(drv.id)} className="rounded-lg bg-neutral-100 px-3 py-2 text-xs font-extrabold text-neutral-700 transition-colors hover:bg-neutral-200">Reject</button>
                                      <button onClick={() => approveDriver(drv)} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-lg shadow-blue-600/20 transition-colors hover:bg-blue-700">Approve</button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  {pendingDrivers.length === 0 && (
                    <div className="bg-white p-16 text-center rounded-3xl border border-dashed border-neutral-300">
                      <div className="text-4xl mb-4">✨</div>
                      <p className="text-lg text-neutral-500 font-bold">You&apos;re all caught up!</p>
                      <p className="text-sm text-neutral-400 mt-1">No pending driver approvals.</p>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'food' && (
                <FoodMarketplaceManager />
              )}

              {activeTab === 'locations' && (
                <LocationManager />
              )}
              {activeTab === 'finance' && <FinanceManager deliveries={deliveries} onUpdated={fetchData} />}

              {activeTab === 'deals' && (
                <DealsManager />
              )}

              {activeTab === 'versions' && (
                <AppVersionManager />
              )}

              {activeTab === 'backend' && <BackendManager />}

            </div>
          )}
        </div>
      </main>

      {notificationsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm" onClick={() => setNotificationsOpen(false)}></div>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden relative z-10">
            <div className="p-6 border-b border-neutral-100 flex items-center justify-between">
              <h3 className="text-xl font-extrabold text-neutral-900">Notifications</h3>
              <div className="flex items-center space-x-2">
                <button onClick={() => { setNotifications([]); setUnreadCount(0); }} className="px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-sm font-bold hover:bg-red-100">Clear deliveries</button>
                <button onClick={() => setNotificationsOpen(false)} className="px-3 py-1.5 bg-neutral-100 text-neutral-700 rounded-lg text-sm font-bold hover:bg-neutral-200">Close</button>
              </div>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-4 space-y-3">
              {notifications.length === 0 && creditNotifications.length === 0 && (
                <div className="py-10 text-center text-neutral-500 font-medium">No notifications yet.</div>
              )}
              {creditNotifications.map(note => <div key={note.id} className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-sm font-extrabold text-emerald-900">{note.title}</p><p className="mt-1 text-sm text-emerald-800">{note.body}</p><p className="mt-2 text-xs text-emerald-700">{new Date(note.created_at).toLocaleString()}</p><button onClick={() => {setNotificationsOpen(false);setActiveTab('finance');}} className="mt-2 text-sm font-bold text-emerald-800 underline">Review credit request</button></div>)}
              {notifications.map((note) => (
                <div key={note.id} className="bg-neutral-50 border border-neutral-200 rounded-2xl p-4">
                  <p className="text-sm font-extrabold text-neutral-900">Requested by {note.customer_name || 'Customer'}</p>
                  <p className="text-xs text-neutral-600 mt-1">{note.vehicle_category || 'motor/bike'} delivery</p>
                  <p className="text-xs text-neutral-500 mt-1">Pickup: {note.pickup_location}</p>
                  <p className="text-xs text-neutral-500 mt-1">Dropoff: {note.dropoff_location}</p>
                  <p className="text-[11px] text-neutral-400 mt-2">{new Date(note.created_at).toLocaleString()}</p>
                </div>
              ))}
              <form onSubmit={sendAppMessage} className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4">
                <h4 className="font-extrabold text-neutral-900">Send an app notification</h4>
                <label className="block text-sm font-bold">Send to<select className="mt-1 w-full rounded-lg border bg-white p-2" value={messageAudience} onChange={e => setMessageAudience(e.target.value as 'driver' | 'client' | 'both')}><option value="driver">All drivers</option><option value="client">All clients</option><option value="both">Both apps</option></select></label>
                <label className="block text-sm font-bold">Title<input className="mt-1 w-full rounded-lg border bg-white p-2" required maxLength={100} value={messageTitle} onChange={e => setMessageTitle(e.target.value)}/></label>
                <label className="block text-sm font-bold">Message<textarea className="mt-1 w-full rounded-lg border bg-white p-2" required maxLength={1000} rows={3} value={messageBody} onChange={e => setMessageBody(e.target.value)}/></label>
                {messageStatus && <p role="status" className="text-sm">{messageStatus}</p>}
                <button disabled={sendingMessage} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{sendingMessage ? 'Sending…' : 'Send notification'}</button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Custom Modal */}
      {modalConfig.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm"
            onClick={() => {
              if (modalConfig.onCancel) {
                modalConfig.onCancel();
              } else {
                modalConfig.onConfirm?.();
              }
            }}
          ></div>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden relative z-10">
            <div className="p-6">
              <h3 className="text-xl font-extrabold text-neutral-900 mb-2">{modalConfig.title}</h3>
              <p className="text-sm font-medium text-neutral-500 mb-6">{modalConfig.message}</p>

              {modalConfig.type === 'prompt' && modalConfig.fields && (
                <form id="modal-form" className="space-y-4 mb-6" onSubmit={(e) => {
                  e.preventDefault();
                  const formData = new FormData(e.currentTarget);
                  const data = Object.fromEntries(
                    Array.from(formData.entries()).map(([key, value]) => [
                      key,
                      String(value),
                    ]),
                  );
                  if (modalConfig.onConfirm) modalConfig.onConfirm(data);
                }}>
                  {modalConfig.fields.map(field => (
                    <div key={field.name}>
                      <label className="block text-xs font-bold text-neutral-700 mb-1 ml-1">{field.label}</label>
                      <input required name={field.name} defaultValue={field.value} className="block w-full border-neutral-300 border rounded-xl shadow-sm p-3 focus:ring-blue-500 focus:border-blue-500 sm:text-sm bg-neutral-50 font-medium transition-all" />
                    </div>
                  ))}
                </form>
              )}

              {modalConfig.type === 'map' && (
                <div className="space-y-4">
                  <div className="rounded-xl overflow-hidden border border-neutral-200 shadow-inner">
                    {modalConfig.mapData ? (
                      <LiveMap
                        driverLat={trackedDriver?.current_lat}
                        driverLng={trackedDriver?.current_lng}
                        driverStatus={trackedDriver?.status}
                        observedAt={trackedDriver?.last_location_update}
                        accuracy={trackedDriver?.location_accuracy_m}
                        pickupLat={modalConfig.mapData.pickupLat}
                        pickupLng={modalConfig.mapData.pickupLng}
                        dropoffLat={modalConfig.mapData.dropoffLat}
                        dropoffLng={modalConfig.mapData.dropoffLng}
                      />
                    ) : (
                      <div className="h-[400px] flex items-center justify-center bg-neutral-100 text-neutral-500 font-bold">No tracking data available.</div>
                    )}
                  </div>
                  <button onClick={() => modalConfig.onConfirm?.()} className="w-full px-4 py-3 bg-neutral-900 text-white font-extrabold rounded-xl hover:bg-black shadow-lg">Close Tracking</button>
                </div>
              )}

              {modalConfig.type !== 'map' && (
                <div className="flex space-x-3 justify-end">
                  {(modalConfig.type === 'confirm' || modalConfig.type === 'prompt') && (
                    <button type="button" onClick={modalConfig.onCancel} className="px-5 py-2.5 bg-neutral-100 text-neutral-600 font-bold rounded-xl hover:bg-neutral-200 transition-colors text-sm">Cancel</button>
                  )}
                  <button
                    type={modalConfig.type === 'prompt' ? 'submit' : 'button'}
                    form={modalConfig.type === 'prompt' ? 'modal-form' : undefined}
                    onClick={modalConfig.type !== 'prompt' ? () => modalConfig.onConfirm?.() : undefined}
                    className="px-5 py-2.5 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 shadow-lg shadow-blue-500/20 transition-all text-sm"
                  >
                    {modalConfig.type === 'alert' ? 'OK' : 'Confirm'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-[9999] flex flex-col items-end space-y-3 pointer-events-none">
        {toasts.map(toast => (
          <div key={toast.id} className="bg-neutral-900 text-white min-w-[280px] px-5 py-4 rounded-xl shadow-2xl font-semibold text-sm border border-neutral-700/50 flex items-start space-x-3 transition-all duration-300 translate-y-0 opacity-100">
            <span className="text-blue-500 mt-0.5">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
            </span>
            <span className="leading-snug flex-1">{toast.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
