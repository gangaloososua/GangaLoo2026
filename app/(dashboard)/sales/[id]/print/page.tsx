import { redirect } from 'next/navigation'

// Round 92: the invoice now lives at /factura/<id> (new design, no sidebar,
// Guardar PDF + WhatsApp). Old links and bookmarks land there.
export default async function PrintReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/factura/${id}`)
}
