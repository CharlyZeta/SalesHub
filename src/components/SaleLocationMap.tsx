import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search, MapPin, MessageSquare, Loader2 } from 'lucide-react';
import { addSystemLog } from '../utils/logger';
import {
  checkStoredGoogleMapsQuota,
  incrementStoredGoogleMapsUsage,
  classifyGeocodeResponse,
  parseCoordinatesInput,
} from '../utils/googleMapsService';

// Fix default Leaflet icon assets urls
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface SaleLocationMapProps {
  address: string;
  city: string;
  province: string;
  coordinates?: { lat: number; lng: number };
  onChangeCoordinates: (coords: { lat: number; lng: number }) => void;
  clientName?: string;
  clientPhone?: string;
  productsText?: string;
  googleMapsApiKey?: string;
}

export const SaleLocationMap: React.FC<SaleLocationMapProps> = ({
  address,
  city,
  province,
  coordinates,
  onChangeCoordinates,
  clientName = '',
  clientPhone = '',
  productsText = '',
  googleMapsApiKey,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [statusText, setStatusText] = useState('');

  // Default to center of Argentina if coordinates are missing
  const defaultLat = -34.6037;
  const defaultLng = -58.3816;
  const currentLat = coordinates?.lat ?? defaultLat;
  const currentLng = coordinates?.lng ?? defaultLng;

  // El mapa se instancia UNA sola vez: se guardan el callback y las coordenadas
  // iniciales en refs para no depender de props cambiantes ni recrear el mapa.
  const onChangeCoordinatesRef = useRef(onChangeCoordinates);
  useEffect(() => {
    onChangeCoordinatesRef.current = onChangeCoordinates;
  }, [onChangeCoordinates]);
  const initialCoordsRef = useRef({ lat: currentLat, lng: currentLng });

  // FIX-GEO-004: última dirección compuesta efectivamente buscada. Permite regeocodificar
  // al editar una venta que ya tiene coordenadas, sin repetir búsquedas innecesarias.
  const lastGeocodedAddressRef = useRef<string | null>(null);

  // Geolocate address using Google Geocoding API
  const geocodeAddress = useCallback(
    async (addrStr: string) => {
      if (!addrStr.trim()) return;
      const normalized = addrStr.trim().replace(/\s+/g, ' ');

      // FIX-GEO-004: si el texto es un par de coordenadas, se aplica directo sin red ni cuota.
      const pasted = parseCoordinatesInput(normalized);
      if (pasted) {
        onChangeCoordinatesRef.current(pasted);
        setStatusText('Coordenadas aplicadas.');
        addSystemLog('INFO', 'Maps', `Coordenadas ingresadas manualmente`, pasted);
        if (mapRef.current) {
          mapRef.current.setView([pasted.lat, pasted.lng], 15);
        }
        return;
      }

      const apiKey = googleMapsApiKey || import.meta.env.VITE_GOOGLE_MAPS_KEY;
      if (!apiKey) {
        addSystemLog(
          'ERROR',
          'Maps',
          'No se encontró la API Key de Google Maps en configuración ni en variables de entorno'
        );
        setStatusText('API Key de Google Maps no configurada en Configuración → General & Ventas');
        return;
      }

      // Validar límite de cuota mensual antes de disparar la consulta de red
      const quotaCheck = checkStoredGoogleMapsQuota();
      if (!quotaCheck.allowed) {
        setStatusText(quotaCheck.reason || 'Límite mensual de consultas a Google Maps alcanzado.');
        addSystemLog('WARN', 'Maps', `Geocodificación omitida por límite mensual: ${quotaCheck.reason}`);
        return;
      }

      setIsSearching(true);
      setStatusText('Buscando dirección...');
      addSystemLog('API', 'Maps', `Iniciando geocodificación Google Maps para: "${addrStr}"`);
      try {
        const query = encodeURIComponent(`${addrStr}`);
        const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${query}&key=${apiKey}`);
        const data = await res.json();

        // FIX-GEO-004: la cuota solo se descuenta si Google respondió OK (BR-003).
        const outcome = classifyGeocodeResponse(data, res.status);
        if (outcome.ok) {
          incrementStoredGoogleMapsUsage();
          lastGeocodedAddressRef.current = normalized;
          const lat = data.results[0].geometry.location.lat;
          const lng = data.results[0].geometry.location.lng;
          onChangeCoordinatesRef.current({ lat, lng });
          setStatusText(outcome.message);
          addSystemLog('INFO', 'Maps', `Geolocalización exitosa para "${addrStr}"`, { lat, lng });
          if (mapRef.current) {
            mapRef.current.setView([lat, lng], 15);
          }
        } else {
          if (outcome.status !== 'ZERO_RESULTS') {
            lastGeocodedAddressRef.current = normalized; // no reintentar en cada tecla una clave rechazada
          }
          setStatusText(outcome.message);
          addSystemLog(
            outcome.status === 'OVER_QUERY_LIMIT' || outcome.status === 'REQUEST_DENIED' ? 'ERROR' : 'WARN',
            'Maps',
            `Geocodificación fallida (${outcome.status}) para "${addrStr}": ${outcome.message}`
          );
        }
      } catch (err: any) {
        console.error('Error al geolocalizar:', err);
        setStatusText('Error al geolocalizar.');
        addSystemLog('ERROR', 'Maps', `Fallo en geocodificación Google Maps: ${err?.message || err}`);
      } finally {
        setIsSearching(false);
      }
    },
    [googleMapsApiKey]
  );

  // Instantiate map once
  useEffect(() => {
    if (!mapContainerRef.current) return;

    try {
      const { lat: startLat, lng: startLng } = initialCoordsRef.current;
      const map = L.map(mapContainerRef.current).setView([startLat, startLng], 15);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(map);

      const marker = L.marker([startLat, startLng], { draggable: true }).addTo(map);

      marker.on('dragend', () => {
        try {
          const pos = marker.getLatLng();
          onChangeCoordinatesRef.current({ lat: pos.lat, lng: pos.lng });
          addSystemLog('INFO', 'Maps', `Marcador de ubicación ajustado manualmente`, { lat: pos.lat, lng: pos.lng });
        } catch (err: any) {
          console.error('Error al arrastrar marcador:', err);
          addSystemLog('ERROR', 'Maps', `Error al actualizar posición del marcador: ${err?.message || err}`);
        }
      });

      mapRef.current = map;
      markerRef.current = marker;

      const resizeTimer = setTimeout(() => {
        map.invalidateSize();
      }, 250);

      return () => {
        clearTimeout(resizeTimer);
        map.remove();
        mapRef.current = null;
        markerRef.current = null;
      };
    } catch (err: any) {
      console.error('Error al inicializar mapa Leaflet:', err);
      addSystemLog('ERROR', 'Maps', `Error al inicializar mapa Leaflet: ${err?.message || err}`);
    }
  }, []);

  // Sync marker position when coordinates change
  useEffect(() => {
    if (markerRef.current && mapRef.current) {
      try {
        markerRef.current.setLatLng([currentLat, currentLng]);
        mapRef.current.setView([currentLat, currentLng]);
      } catch (err: any) {
        console.error('Error al sincronizar posición del mapa:', err);
      }
    }
  }, [currentLat, currentLng]);

  // FIX-GEO-004: autoguardado al cambiar la dirección compuesta, incluso si la venta
  // ya tiene coordenadas (edición). Solo busca cuando la dirección difiere de la última buscada.
  const geocodedOnceRef = useRef(false);

  useEffect(() => {
    const fullAddress = `${address}, ${city}, ${province}, Argentina`.trim().replace(/\s+/g, ' ');
    if (!address) return;
    if (lastGeocodedAddressRef.current === fullAddress) return;
    // Primera vez con una venta ya ubicada (edición): se toma como base sin gastar cupo.
    if (!geocodedOnceRef.current && coordinates) {
      geocodedOnceRef.current = true;
      lastGeocodedAddressRef.current = fullAddress;
      return;
    }
    geocodedOnceRef.current = true;
    const timer = setTimeout(() => {
      geocodeAddress(fullAddress);
    }, 1500);
    return () => clearTimeout(timer);
  }, [address, city, province, coordinates, geocodeAddress]);

  const handleManualSearch = () => {
    if (!searchQuery.trim()) return;
    // Si parece un par de coordenadas pero parseCoordinatesInput lo rechaza (fuera de rango),
    // avisar sin llamar a Google (AC-003).
    const looksLikeCoords = /-?\d{1,3}([.,]\d+)?\s*(N|S)?[, ]+\s*-?\d{1,3}([.,]\d+)?\s*(E|O|W)?/i.test(
      searchQuery.trim().replace(/°/g, ' ')
    );
    if (looksLikeCoords && !parseCoordinatesInput(searchQuery)) {
      setStatusText('Coordenadas inválidas: revisá el rango (lat -90..90, lng -180..180).');
      addSystemLog('WARN', 'Maps', `Coordenadas pegadas fuera de rango o mal formadas: "${searchQuery}"`);
      return;
    }
    geocodeAddress(searchQuery);
  };

  const shareText = `📍 Ubicación de Entrega
👤 Cliente: ${clientName || 'Sin Nombre'}
🏠 Domicilio: ${address.trim()}, ${city.trim()}, ${province.trim()}
📞 Teléfono: ${clientPhone || 'Sin Teléfono'}
📦 Productos: ${productsText || 'Ninguno'}
🗺️ Mapa: https://www.google.com/maps?q=${currentLat},${currentLng}`;

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800">
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <h3 className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
          <MapPin className="w-4 h-4 text-red-500" /> Localizador Geográfico
        </h3>
        <p className="text-[10px] text-slate-500">
          Mueve el pin en el mapa para corregir la ubicación si es necesario.
        </p>

        {/* Search Container: NOT a form to avoid bubbling submit to parent SaleFormModal form */}
        <div className="flex gap-1.5">
          <input
            type="text"
            placeholder="Buscar dirección manualmente..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                handleManualSearch();
              }
            }}
            className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[11px] focus:outline-none focus:border-blue-500 text-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={isSearching}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleManualSearch();
            }}
            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          </button>
        </div>

        {statusText && <p className="text-[10px] font-medium text-blue-600 dark:text-blue-400">{statusText}</p>}
      </div>

      <div className="flex-1 min-h-[250px] relative z-10" ref={mapContainerRef} />

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 gap-2 text-[10px] font-mono text-slate-500">
        <div>Lat: {currentLat.toFixed(6)}</div>
        <div>Lng: {currentLng.toFixed(6)}</div>
      </div>

      <div className="p-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-center">
        <a
          href={`https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            addSystemLog(
              'INFO',
              'Maps',
              `Ubicación compartida por WhatsApp para cliente ${clientName || 'Sin Nombre'}`
            );
          }}
          className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2 px-3 rounded flex items-center justify-center gap-1.5 text-xs transition-colors cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span className="font-semibold">Compartir Ubicación por WhatsApp</span>
        </a>
      </div>
    </div>
  );
};
