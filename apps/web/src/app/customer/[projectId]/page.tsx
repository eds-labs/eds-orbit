import { CustomerPortal } from "@/modules/finance/customer-portal";
export default async function CustomerPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <CustomerPortal projectId={projectId} />;
}
