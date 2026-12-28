from datetime import datetime
import math
import requests
from PIL import ExifTags, Image


NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "CivicPulse2.0/1.0 (Civic Issue Intelligence)"


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * earth_r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def reverse_geocode_coordinates(latitude: float, longitude: float) -> dict:
    """
    Convert GPS coordinates into a readable address and city using OpenStreetMap Nominatim.
    Falls back cleanly to formatted coordinates when external geocoding is unavailable.
    """
    fallback_addr = f"Lat {latitude:.6f}, Lng {longitude:.6f}"
    try:
        resp = requests.get(
            NOMINATIM_REVERSE_URL,
            params={
                "lat": f"{latitude:.6f}",
                "lon": f"{longitude:.6f}",
                "format": "jsonv2",
                "addressdetails": 1,
                "zoom": 18,
            },
            headers={"User-Agent": USER_AGENT, "Accept-Language": "en"},
            timeout=5,
        )
        if resp.status_code == 200:
            data = resp.json()
            addr = data.get("address") or {}
            city = (
                addr.get("city")
                or addr.get("town")
                or addr.get("village")
                or addr.get("municipality")
                or addr.get("state_district")
                or addr.get("county")
                or ""
            )
            locality = (
                addr.get("suburb")
                or addr.get("neighbourhood")
                or addr.get("quarter")
                or addr.get("road")
                or ""
            )
            state = addr.get("state") or ""
            short_parts = [p for p in (locality, city) if p]
            short_label = ", ".join(short_parts) if short_parts else (city or state or fallback_addr)
            display_name = data.get("display_name") or short_label or fallback_addr
            return {
                "latitude": round(latitude, 6),
                "longitude": round(longitude, 6),
                "display_name": display_name,
                "short_label": short_label,
                "city": city,
                "locality": locality,
                "road": addr.get("road") or "",
                "state": state,
                "postcode": addr.get("postcode") or "",
                "country": addr.get("country") or "",
                "source": "NOMINATIM",
            }
    except requests.RequestException:
        pass

    return {
        "latitude": round(latitude, 6),
        "longitude": round(longitude, 6),
        "display_name": fallback_addr,
        "short_label": fallback_addr,
        "city": "",
        "locality": "",
        "road": "",
        "state": "",
        "postcode": "",
        "country": "",
        "source": "COORDINATE_FALLBACK",
    }


def search_location_query(query: str, limit: int = 5) -> list[dict]:
    """Forward-geocode a city, locality, or address query for manual map centering."""
    clean = (query or "").strip()
    if len(clean) < 2:
        return []
    try:
        resp = requests.get(
            NOMINATIM_SEARCH_URL,
            params={
                "q": clean,
                "format": "jsonv2",
                "addressdetails": 1,
                "limit": limit,
            },
            headers={"User-Agent": USER_AGENT, "Accept-Language": "en"},
            timeout=5,
        )
        if resp.status_code == 200:
            results = []
            for item in resp.json():
                addr = item.get("address") or {}
                city = (
                    addr.get("city")
                    or addr.get("town")
                    or addr.get("village")
                    or addr.get("state_district")
                    or ""
                )
                results.append(
                    {
                        "display_name": item.get("display_name") or clean,
                        "city": city,
                        "latitude": round(float(item["lat"]), 6),
                        "longitude": round(float(item["lon"]), 6),
                    }
                )
            return results
    except (requests.RequestException, ValueError, KeyError):
        pass
    return []


def _dms_to_decimal(dms, ref: str) -> float | None:
    try:
        deg = float(dms[0])
        minutes = float(dms[1])
        sec = float(dms[2])
        val = deg + (minutes / 60.0) + (sec / 3600.0)
        if ref in ("S", "W"):
            val = -val
        return round(val, 6)
    except Exception:
        return None


def inspect_image_capture_metadata(
    image_file,
    submitted_lat: float | None,
    submitted_lng: float | None,
    captured_at: datetime | None,
) -> dict:
    """
    Inspect optional EXIF metadata on uploaded image for obvious inconsistencies.
    Canvas-captured browser images normally strip EXIF, so missing EXIF is treated as neutral.
    """
    report = {
        "has_exif": False,
        "exif_gps_present": False,
        "exif_mismatch_detected": False,
        "notes": [],
    }
    if not image_file:
        return report

    try:
        pos = image_file.tell() if hasattr(image_file, "tell") else None
        img = Image.open(image_file)
        exif = img.getexif()
        if pos is not None:
            image_file.seek(pos)

        if not exif:
            return report

        report["has_exif"] = True
        tag_map = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}

        dt_str = tag_map.get("DateTimeOriginal") or tag_map.get("DateTime")
        if dt_str and captured_at:
            try:
                exif_dt = datetime.strptime(str(dt_str), "%Y:%m:%d %H:%M:%S")
                diff_hours = abs((captured_at.replace(tzinfo=None) - exif_dt).total_seconds()) / 3600.0
                if diff_hours > 24.0:
                    report["exif_mismatch_detected"] = True
                    report["notes"].append(
                        f"EXIF timestamp differs from capture timestamp by {diff_hours:.1f}h."
                    )
            except ValueError:
                pass

        gps_ifd = exif.get_ifd(0x8825) if hasattr(exif, "get_ifd") else None
        if gps_ifd:
            gps_map = {ExifTags.GPSTAGS.get(k, k): v for k, v in gps_ifd.items()}
            lat_dms = gps_map.get("GPSLatitude")
            lat_ref = gps_map.get("GPSLatitudeRef", "N")
            lng_dms = gps_map.get("GPSLongitude")
            lng_ref = gps_map.get("GPSLongitudeRef", "E")
            if lat_dms and lng_dms:
                exif_lat = _dms_to_decimal(lat_dms, lat_ref)
                exif_lng = _dms_to_decimal(lng_dms, lng_ref)
                if exif_lat is not None and exif_lng is not None and submitted_lat is not None and submitted_lng is not None:
                    report["exif_gps_present"] = True
                    dist_m = _haversine_meters(exif_lat, exif_lng, submitted_lat, submitted_lng)
                    if dist_m > 5000.0:
                        report["exif_mismatch_detected"] = True
                        report["notes"].append(
                            f"EXIF GPS differs from submitted capture GPS by {dist_m / 1000.0:.2f} km."
                        )
    except Exception:
        try:
            image_file.seek(0)
        except Exception:
            pass

    return report
