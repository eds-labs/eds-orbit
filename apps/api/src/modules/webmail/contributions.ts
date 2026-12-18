import { processWorkMail } from "./work-automation.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { webmailSwitchedOn } from "./gate.ts";
import { webmailMailboxUse } from "./mailboxes.ts";
import { webmailMaintenance, webmailRetention } from "./maintenance.ts";
import { webmailRoutes } from "./routes.ts";

/** What the webmail module plugs into the platform. */
export const webmailContributions: ModuleContributions = {
  available: webmailSwitchedOn,
  unavailableCode: "WEBMAIL_DISABLED",
  projectDisabledCode: "WEBMAIL_DISABLED",
  routes: webmailRoutes,
  // Only mailboxes explicitly bound to a Work workflow enqueue intake jobs.
  emailInbound: {
    queueClass: "webmail_work_intake",
    configuredMailboxesOnly: true,
    mailboxUse: webmailMailboxUse,
  },
  jobs: [
    {
      queueClass: "webmail_work_intake",
      concurrency: 1,
      leaseMs: 30000,
      handler: async ({ scope, job }) => {
        await processWorkMail(scope, job.resourceId);
      },
    },
  ],
  periodic: [webmailMaintenance],
  retention: webmailRetention,
  // Roundcube is a separate deployment configured by the environment only.
  integrations: [
    {
      id: "webmail",
      label: { en: "Webmail", de: "Webmail" },
      category: "email",
      authType: "environment",
      scopes: [],
      storage: ["environment"],
      checkable: false,
    },
  ],
};
