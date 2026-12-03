"use client";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { useModuleMembers } from "@/platform/ui/module-access";
import { Meetings } from "./meeting-view";
import { TeamChat } from "./team-chat-view";
export function Collaboration() {
  const params = useSearchParams(),
    { locale } = useWorkspace(),
    people = useModuleMembers("collaboration");
  return (
    <div className="support-page">
      <PageHead
        title={locale === "de" ? "Zusammenarbeit" : "Collaboration"}
        description={
          locale === "de"
            ? "Besprechungen, Kalender und Teamchat."
            : "Meetings, calendar and team chat."
        }
      />
      <ResourceError error={people.error} retry={people.refresh} />
      <Meetings
        key={params.get("session")}
        initial={params.get("session")}
        members={people.members}
      />
      <TeamChat initial={params.get("room")} members={people.members} />
    </div>
  );
}
