// CRSF (Crossfire) telemetry simulator -- GPS frame (type 0x02).
//
// Frame layout, same as ExpressLRS 4.x / iNav 10+ / Betaflight:
//   [sync/address][len][type][payload big-endian][crc8]
// The u360gts firmware accepts sync 0xC8 (CRSF_SYNC_BYTE, what ELRS 4.x and
// the flight controllers emit) and 0xEA (the classic radio address).
//
// GPS payload (15 bytes, big-endian):
//   int32  latitude      degrees x 1e7
//   int32  longitude     degrees x 1e7
//   uint16 ground speed  km/h x 10
//   uint16 heading       degrees x 100
//   uint16 altitude      metres + 1000 offset
//   uint8  satellites
//
// CRC-8 over type+payload: poly 0xD5, init 0, no reflection (same table as
// the firmware's crossfire.c crc8tab).
//
// Note: CRSF carries no fix-type field -- the tracker derives the fix from
// the satellite count (>= 5 sats), so the #simulation-fixtype selector does
// not apply to this protocol.

var CRSF_SYNC_BYTE = 0xC8;
var CRSF_FRAMETYPE_GPS = 0x02;

function crsfCrc8(data)
{
	var crc = 0;
	for (var i = 0; i < data.length; i++) {
		crc ^= data[i];
		for (var b = 0; b < 8; b++) {
			crc = (crc & 0x80) ? ((crc << 1) ^ 0xD5) & 0xFF : (crc << 1) & 0xFF;
		}
	}
	return crc;
}

function buildCrsfGpsPacket(lat, lon, altitude, speedKmh, headingDeg, sats)
{
	var frame = new Uint8Array(19); // sync + len + type + 15 payload + crc
	var view = new DataView(frame.buffer);

	frame[0] = CRSF_SYNC_BYTE;
	frame[1] = 17; // len = type + payload + crc
	frame[2] = CRSF_FRAMETYPE_GPS;

	view.setInt32(3, Math.round(lat * 1e7), false); // degrees x 1e7
	view.setInt32(7, Math.round(lon * 1e7), false);
	view.setUint16(11, Math.round(speedKmh * 10) & 0xFFFF, false); // km/h x 10
	var heading = Math.round(headingDeg * 100) % 36000; // degrees x 100
	if (heading < 0)
		heading += 36000;
	view.setUint16(13, heading, false);
	var alt = Math.round(altitude) + 1000; // metres + 1000 offset
	view.setUint16(15, Math.max(0, Math.min(alt, 0xFFFF)), false);
	frame[17] = sats & 0xFF;

	frame[18] = crsfCrc8(frame.subarray(2, 18)); // crc over type + payload

	return frame;
}