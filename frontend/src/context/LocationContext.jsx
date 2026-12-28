import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuth } from "./AuthContext";
import { complaintsApi } from "../services/civicService";

const LocationContext = createContext(null);

const STORAGE_KEY = "civicpulse_user_location";
const PROMPTED_KEY = "civicpulse_geo_attempted";

export function LocationProvider({ children }) {
  const { isAuthenticated } = useAuth();
  const [location, setLocation] = useState(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [status, setStatus] = useState(location ? "ready" : "idle");
  const [error, setError] = useState("");
  const detectingRef = useRef(false);

  const persistLocation = useCallback((loc) => {
    setLocation(loc);
    if (loc) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(loc));
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const detectLocation = useCallback(
    async ({ force = false } = {}) => {
      if (detectingRef.current) return null;
      if (!navigator.geolocation) {
        setStatus("unavailable");
        setError("Geolocation is unavailable in this browser. Select your location manually.");
        return null;
      }
      if (!force && sessionStorage.getItem(PROMPTED_KEY) === "denied") {
        setStatus("denied");
        return null;
      }

      detectingRef.current = true;
      setStatus("detecting");
      setError("");

      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const lat = Number(pos.coords.latitude.toFixed(6));
            const lng = Number(pos.coords.longitude.toFixed(6));
            const accuracy = Math.round(pos.coords.accuracy || 0);
            sessionStorage.setItem(PROMPTED_KEY, "granted");

            let geo = null;
            try {
              geo = await complaintsApi.reverseGeocode(lat, lng);
            } catch {
              geo = null;
            }

            const locObj = {
              latitude: lat,
              longitude: lng,
              accuracy,
              address: geo?.display_name || `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
              city: geo?.city || geo?.state || "",
              shortLabel:
                geo?.short_label || geo?.city || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
              source: "gps",
              updatedAt: new Date().toISOString(),
            };
            persistLocation(locObj);
            setStatus("ready");
            detectingRef.current = false;
            resolve(locObj);
          },
          (geoErr) => {
            detectingRef.current = false;
            if (geoErr?.code === 1) {
              sessionStorage.setItem(PROMPTED_KEY, "denied");
              setStatus("denied");
              setError(
                "Location permission denied. You can choose your city manually or enable location access in browser settings."
              );
            } else if (geoErr?.code === 2) {
              setStatus("unavailable");
              setError("GPS signal unavailable. You can search and select your location manually.");
            } else {
              setStatus("error");
              setError("Location detection timed out. Retry or choose your location manually.");
            }
            resolve(null);
          },
          {
            enableHighAccuracy: true,
            timeout: 12000,
            maximumAge: 60000,
          }
        );
      });
    },
    [persistLocation]
  );

  const setManualLocation = useCallback(
    (manual) => {
      const locObj = {
        latitude: Number(manual.latitude),
        longitude: Number(manual.longitude),
        accuracy: null,
        address: manual.address || manual.display_name || "",
        city: manual.city || "",
        shortLabel:
          manual.shortLabel ||
          manual.city ||
          manual.display_name?.split(",")?.[0] ||
          `${Number(manual.latitude).toFixed(4)}, ${Number(manual.longitude).toFixed(4)}`,
        source: "manual",
        updatedAt: new Date().toISOString(),
      };
      persistLocation(locObj);
      setStatus("ready");
      setError("");
      return locObj;
    },
    [persistLocation]
  );

  const clearLocation = useCallback(() => {
    persistLocation(null);
    setStatus("idle");
    setError("");
  }, [persistLocation]);

  // Detect once per authenticated session without nagging across every route
  useEffect(() => {
    if (!isAuthenticated) return;
    if (location) return;
    if (sessionStorage.getItem(PROMPTED_KEY)) return;
    sessionStorage.setItem(PROMPTED_KEY, "attempted");
    detectLocation();
  }, [isAuthenticated, location, detectLocation]);

  return (
    <LocationContext.Provider
      value={{
        location,
        status,
        error,
        detectLocation,
        setManualLocation,
        clearLocation,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useUserLocation() {
  const ctx = useContext(LocationContext);
  if (!ctx) throw new Error("useUserLocation must be used inside LocationProvider");
  return ctx;
}
