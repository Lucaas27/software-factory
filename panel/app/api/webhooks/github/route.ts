// The App's webhook points here until an always-on orchestrator gives its own URL in Settings.
// Deliveries are acknowledged and dropped; the orchestrator polls GitHub anyway.
export async function POST() {
  return new Response(null, { status: 204 });
}
