"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Loader2, MapPin, Plus, X } from 'lucide-react';
import { BICYCLE_MAX_KM, LONG_DISTANCE_PER_KM, PRICING, type DeliveryQuote, type VehicleCategory } from '@/lib/delivery-pricing';
import { createSuggestionCache, matchSavedLocations, mergeLocations, normalizeLocationQuery, type AddisLocation as Location } from '@/lib/location-suggestions';

type LocationValue = { text: string; selected: Location | null };
const suggestionCache = createSuggestionCache();
let catalogRequest: Promise<Location[]> | null = null;
let catalogExpires = 0;

function loadLocationCatalog() {
  if (!catalogRequest || Date.now() >= catalogExpires) {
    catalogExpires = Date.now() + 30000;
    catalogRequest = fetch('/api/locations/catalog').then(async response => {
      if (!response.ok) throw new Error('Could not load saved locations.');
      const payload = await response.json();
      return Array.isArray(payload.locations) ? payload.locations as Location[] : [];
    }).catch(error => { catalogRequest = null; throw error; });
  }
  return catalogRequest;
}
export type CreatedDelivery = {
  id: string;
  customer_name: string;
  customer_phone: string;
  pickup_location: string;
  dropoff_location: string;
  package_type: string;
  delivery_fee: string | null;
  status: string;
  driver_id: string | null;
  created_at: string;
};

const field = 'mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5 text-base text-neutral-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

function LocationField({ label, value, onChange, catalog }: {
  label: string;
  value: LocationValue;
  onChange: (value: LocationValue) => void;
  catalog: Location[] | null;
}) {
  const id = useId();
  const [remote, setRemote] = useState<{ query: string; locations: Location[] } | null>(null);
  const [searching, setSearching] = useState<{ query: string; catalog: Location[] | null } | null>(null);
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = normalizeLocationQuery(value.text);
  const saved = matchSavedLocations(catalog ?? [], query);
  const cached = mergeLocations(suggestionCache.get(`database:${query}`) ?? [], suggestionCache.get(`online:${query}`) ?? []);
  const results = mergeLocations(saved, mergeLocations(cached, remote?.query === query ? remote.locations : []));
  const loading = searching?.query === query && searching.catalog === catalog;

  useEffect(() => {
    const query = normalizeLocationQuery(value.text);
    if (value.selected || query.length < 2) return;
    const controller = new AbortController();
    const saved = matchSavedLocations(catalog ?? [], query);
    const sources: Array<{ name: 'database' | 'online'; delay: number }> = [];
    if ((!catalog || saved.length === 0) && !suggestionCache.get(`database:${query}`)) sources.push({ name: 'database', delay: 120 });
    if (query.length >= 3 && saved.length < 12 && !suggestionCache.get(`online:${query}`)) sources.push({ name: 'online', delay: 400 });
    let pending = sources.length;
    const timers = sources.map(source => window.setTimeout(async () => {
      setSearching({ query, catalog });
      try {
        const response = await fetch(`/api/locations/search?q=${encodeURIComponent(query)}&limit=12&source=${source.name}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Location search failed. Try typing the location again.');
        const payload = await response.json();
        if (controller.signal.aborted) return;
        const locations = Array.isArray(payload.locations) ? payload.locations as Location[] : [];
        suggestionCache.set(`${source.name}:${query}`, locations);
        setRemote(previous => ({ query, locations: mergeLocations(previous?.query === query ? previous.locations : [], locations) }));
        setMessage('');
      } catch (error) {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Location search failed.');
      } finally {
        if (!controller.signal.aborted && --pending === 0) {
          setSearching(null);
          const matches = mergeLocations(saved, mergeLocations(suggestionCache.get(`database:${query}`) ?? [], suggestionCache.get(`online:${query}`) ?? []));
          if (!matches.length) setMessage(previous => previous || 'No locations found. Try another neighborhood or landmark.');
        }
      }
    }, source.delay));
    return () => { timers.forEach(window.clearTimeout); controller.abort(); };
  }, [value.text, value.selected, catalog]);

  const select = (location: Location) => {
    onChange({ text: location.name, selected: location });
    setOpen(false); setRemote(null); setActive(-1); setMessage(''); setSearching(null);
  };

  return <div className="relative" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <label htmlFor={id} className="text-sm font-bold text-neutral-700">{label}</label>
    <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open}
      aria-controls={`${id}-results`} aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      aria-describedby={`${id}-help`} required autoComplete="off" value={value.text}
      placeholder="Search a neighborhood or landmark" className={field}
      onFocus={() => { if (!value.selected && value.text.trim().length >= 2) setOpen(true); }}
      onChange={event => {
        onChange({ text: event.target.value, selected: null });
        setMessage(''); setSearching(null); setActive(-1);
        setOpen(event.target.value.trim().length >= 2);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') { setOpen(false); setActive(-1); }
        if (event.key === 'ArrowDown' && results.length) {
          event.preventDefault(); setOpen(true); setActive(index => Math.min(index + 1, results.length - 1));
        }
        if (event.key === 'ArrowUp' && results.length) {
          event.preventDefault(); setActive(index => Math.max(index - 1, 0));
        }
        if (event.key === 'Enter' && open) {
          event.preventDefault();
          if (active >= 0 && results[active]) select(results[active]);
        }
      }} />
    <p id={`${id}-help`} className={`mt-1 text-sm ${value.selected ? 'text-emerald-700' : 'text-neutral-500'}`}>
      {value.selected ? 'Map location selected' : 'Choose a suggestion to save its map location.'}
    </p>
    {open && <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-xl border border-neutral-200 bg-white shadow-xl">
      <ul id={`${id}-results`} role="listbox" aria-label={`${label} suggestions`} className="max-h-64 overflow-auto py-1">
        {results.map((location, index) => <li key={`${location.latitude}-${location.longitude}-${index}`}
          id={`${id}-${index}`} role="option" aria-selected={active === index}
          onMouseDown={event => event.preventDefault()} onClick={() => select(location)}
          className={`flex cursor-pointer items-start gap-2 px-3 py-2.5 text-sm hover:bg-blue-50 ${active === index ? 'bg-blue-50' : ''}`}>
          <MapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          <span><span className="font-semibold text-neutral-900">{location.name}</span>
            <span className="block text-neutral-500">{location.source === 'osm_live' ? 'OpenStreetMap' : 'Saved neighborhood'}</span>
          </span>
        </li>)}
      </ul>
      <p role="status" className="px-3 pb-2 text-sm text-neutral-500">{loading ? (results.length ? 'Searching more places…' : 'Searching locations…') : message || (results.length ? '' : 'Search a neighborhood or landmark.')}</p>
      <p className="border-t border-neutral-100 px-3 py-2 text-xs text-neutral-500">Location data © OpenStreetMap contributors</p>
    </div>}
  </div>;
}

export default function NewDeliveryForm({ onCreated }: { onCreated: (delivery: CreatedDelivery) => void }) {
  const [catalog, setCatalog] = useState<Location[] | null>(null);
  const [open, setOpen] = useState(false);
  const [pickup, setPickup] = useState<LocationValue>({ text: '', selected: null });
  const [dropoff, setDropoff] = useState<LocationValue>({ text: '', selected: null });
  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>('Motor');
  const [quote, setQuote] = useState<(DeliveryQuote & { key: string }) | null>(null);
  const [quoteError, setQuoteError] = useState<{ key: string; message: string } | null>(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const phoneInput = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) phoneInput.current?.focus(); }, [open]);
  useEffect(() => {
    let mounted = true;
    void loadLocationCatalog().then(locations => { if (mounted) setCatalog(locations); }).catch(() => {
      // Per-query database search remains available if preloading fails.
    });
    return () => { mounted = false; };
  }, []);

  const routeKey = pickup.selected && dropoff.selected ? JSON.stringify({
    pickup_lat: pickup.selected.latitude, pickup_lng: pickup.selected.longitude,
    dropoff_lat: dropoff.selected.latitude, dropoff_lng: dropoff.selected.longitude,
    vehicle_category: vehicleCategory,
  }) : null;
  const currentQuote = quote?.key === routeKey ? quote : null;
  const pricingError = quoteError?.key === routeKey ? quoteError.message : '';
  const priceLoading = Boolean(routeKey && !currentQuote && !pricingError);
  const activeVehicle = currentQuote?.vehicle_category ?? vehicleCategory;
  const { base, perKm } = PRICING[activeVehicle];

  useEffect(() => {
    if (!routeKey) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/admin/deliveries/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: routeKey,
          signal: controller.signal,
        });
        if (response.status === 401) throw new Error('Your admin session expired. Sign in again to calculate the fee.');
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not calculate the delivery fee.');
        if (!controller.signal.aborted) {
          setQuote({ ...result as DeliveryQuote, key: routeKey });
          setQuoteError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setQuoteError({ key: routeKey, message: error instanceof Error ? error.message : 'Could not calculate the delivery fee.' });
      }
    })();
    return () => controller.abort();
  }, [routeKey, quoteRetry]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError(''); setNotice('');
    if (!pickup.selected || !dropoff.selected) {
      setError('Select both pickup and dropoff from the location suggestions.'); return;
    }
    if (!currentQuote) {
      setError('Wait for the delivery fee to calculate before requesting delivery.'); return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    submitting.current = true; setBusy(true);
    try {
      const response = await fetch('/api/admin/deliveries', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_phone: data.get('customer_phone'), customer_name: data.get('customer_name'),
          pickup_location: pickup.text, dropoff_location: dropoff.text,
          pickup_lat: pickup.selected.latitude, pickup_lng: pickup.selected.longitude,
          dropoff_lat: dropoff.selected.latitude, dropoff_lng: dropoff.selected.longitude,
          package_type: data.get('package_type'), vehicle_category: currentQuote.vehicle_category,
        }),
      });
      if (response.status === 401) throw new Error('Your admin session expired. Sign in again before creating a delivery.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not create the delivery.');
      onCreated(result as CreatedDelivery);
      form.reset(); setPickup({ text: '', selected: null }); setDropoff({ text: '', selected: null });
      setVehicleCategory('Motor'); setQuote(null); setQuoteError(null);
      setOpen(false); toggle.current?.focus();
      setNotice('Delivery created. Assign a driver from its Pending delivery card.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not create the delivery.');
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-neutral-600">Create a delivery for a customer calling by phone.</p>
      <button ref={toggle} type="button" aria-expanded={open} aria-controls="new-delivery-form" disabled={busy}
        onClick={() => { setOpen(!open); setError(''); setNotice(''); }}
        className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
        {open ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{open ? 'Close form' : 'New delivery'}
      </button>
    </div>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <form id="new-delivery-form" hidden={!open} onSubmit={submit} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-lg font-extrabold text-neutral-900">New phone delivery</h2>
      <p className="mt-1 text-sm text-neutral-500">Enter the caller’s phone number and choose the pickup and dropoff locations.</p>
      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <fieldset disabled={busy} className="mt-4 grid gap-4 sm:grid-cols-2 disabled:opacity-60">
        <label className="text-sm font-bold text-neutral-700">Customer phone
          <input ref={phoneInput} name="customer_phone" type="tel" autoComplete="tel" required maxLength={40} placeholder="09… / 07… / +251…" className={field} />
        </label>
        <label className="text-sm font-bold text-neutral-700">Customer name (optional)
          <input name="customer_name" autoComplete="name" maxLength={150} className={field} />
        </label>
        <LocationField label="Pickup" value={pickup} onChange={setPickup} catalog={catalog} />
        <LocationField label="Dropoff" value={dropoff} onChange={setDropoff} catalog={catalog} />
        <label className="text-sm font-bold text-neutral-700">Package type
          <select name="package_type" defaultValue="Other" className={field}>
            {['Documents', 'Small Box', 'Food/Groceries', 'Electronics', 'Other'].map(type => <option key={type}>{type}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold text-neutral-700">Vehicle
          <select name="vehicle_category" value={activeVehicle} onChange={event => setVehicleCategory(event.target.value as VehicleCategory)} className={field}>
            <option value="Motor">Motorbike</option>
            <option value="Bike" disabled={Boolean(currentQuote && currentQuote.distance_km > BICYCLE_MAX_KM)}>Bike</option>
          </select>
        </label>
        <div className="sm:col-span-2">
          <label htmlFor="admin-delivery-fee" className="text-sm font-bold text-neutral-700">Delivery fee in Birr
            <input id="admin-delivery-fee" name="delivery_fee" readOnly value={currentQuote?.delivery_fee ?? ''}
              placeholder={priceLoading ? 'Calculating…' : 'Select pickup and dropoff'} aria-describedby="admin-delivery-price-details"
              className={`${field} bg-neutral-50 font-bold`} />
          </label>
          <div id="admin-delivery-price-details" aria-live="polite" className="mt-2 text-sm text-neutral-600">
            {priceLoading ? <p className="flex items-center gap-2"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />Calculating road distance and delivery fee…</p>
              : currentQuote ? <>
                <p>{currentQuote.distance_km.toFixed(1)} km by road · {base} Birr base + {perKm} Birr/km for the first {BICYCLE_MAX_KM} km, then {LONG_DISTANCE_PER_KM} Birr/km. Rounded to the nearest 10 Birr.</p>
                {currentQuote.distance_km > BICYCLE_MAX_KM && <p className="mt-1 font-semibold text-blue-700">Motorbike required for deliveries over {BICYCLE_MAX_KM} km.</p>}
              </> : !pricingError && <p>Calculated automatically using the same rates as customer bookings.</p>}
          </div>
          {pricingError && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-700">
            <p>{pricingError}</p>
            <button type="button" onClick={() => { setQuote(null); setQuoteError(null); setQuoteRetry(attempt => attempt + 1); }} className="rounded-lg border border-red-200 px-3 py-1.5 font-bold hover:bg-red-50">Retry calculation</button>
          </div>}
        </div>
      </fieldset>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy || !currentQuote} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{busy ? 'Creating delivery…' : 'Request delivery'}
        </button>
        <p className="text-sm text-neutral-500">The request will appear as Pending for driver assignment.</p>
      </div>
    </form>
  </section>;
}
