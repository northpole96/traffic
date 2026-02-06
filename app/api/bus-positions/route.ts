import { NextResponse } from 'next/server';

// Manhattan bus lines to track
const MANHATTAN_LINES = [
    'M1', 'M2', 'M3', 'M4', 'M5', 'M7', 'M8', 'M9', 'M10', 'M11',
    'M12', 'M14A', 'M14D', 'M15', 'M20', 'M21', 'M22', 'M23', 'M31', 'M34',
    'M35', 'M42', 'M50', 'M55', 'M57', 'M60', 'M66', 'M72', 'M79', 'M86',
    'M96', 'M98', 'M100', 'M101', 'M102', 'M103', 'M104', 'M106', 'M116'
];

export async function GET() {
    const MTA_KEY = process.env.MTA_API_KEY;

    if (!MTA_KEY) {
        return NextResponse.json({ error: 'MTA_API_KEY not configured', mock: true }, { status: 200 });
    }

    try {
        // Fetch multiple lines in parallel (batch of 10 at a time to avoid rate limits)
        const allVehicles: any[] = [];

        for (let i = 0; i < MANHATTAN_LINES.length; i += 10) {
            const batch = MANHATTAN_LINES.slice(i, i + 10);
            const requests = batch.map(async (line) => {
                const url = `https://bustime.mta.info/api/siri/vehicle-monitoring.json?key=${MTA_KEY}&LineRef=MTA%20NYCT_${line}&VehicleMonitoringDetailLevel=calls`;
                try {
                    const res = await fetch(url);
                    const data = await res.json();
                    const activities = data.Siri?.ServiceDelivery?.VehicleMonitoringDelivery?.[0]?.VehicleActivity || [];
                    return activities.map((activity: any) => {
                        const journey = activity.MonitoredVehicleJourney;
                        if (!journey?.VehicleLocation) return null;
                        return {
                            id: journey.VehicleRef,
                            lat: journey.VehicleLocation.Latitude,
                            lon: journey.VehicleLocation.Longitude,
                            route: journey.PublishedLineName || line,
                            bearing: journey.Bearing,
                            timestamp: activity.RecordedAtTime
                        };
                    }).filter(Boolean);
                } catch {
                    return [];
                }
            });
            const results = await Promise.all(requests);
            results.forEach(r => allVehicles.push(...r));
        }

        console.log('[MTA] Total vehicles fetched:', allVehicles.length);

        return NextResponse.json({ vehicles: allVehicles, mock: false });
    } catch (error) {
        console.error('[MTA] Fetch Error:', error);
        return NextResponse.json({ error: 'Failed to fetch MTA data', mock: true }, { status: 500 });
    }
}
