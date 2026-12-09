import type { SkillImportDetails } from "@pibot/skills-contract";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";

/**
 * What the connections UI borrows from the app. Capabilities never import each other's
 * UI, so the desktop composition root supplies the work receipt view; without a provider the
 * recent-use rows simply have no receipt to open.
 */
export interface ConnectorsUiPorts {
  /** Work receipt of one run (the same view chat replies and routine runs show). */
  RunReceipt?: ComponentType<{ runId: string }>;
  /**
   * The skills capability's card for a program a skill needs (install it into Pi Bot's folder,
   * or copy a system command and check again). Without it previews only list the program.
   */
  SkillProgramSetup?: ComponentType<{
    botId: string;
    skillName: string;
    program: NonNullable<SkillImportDetails["cliPrograms"]>[number];
    compact?: boolean;
    onResolved?(program: string): void;
  }>;
  /** Offers to remove programs Pi Bot installed once no saved skill uses them. */
  UnusedProgramsNotice?: ComponentType;
}

const Context = createContext<ConnectorsUiPorts>({});

export function ConnectorsUiProvider({
  ports,
  children,
}: {
  ports: ConnectorsUiPorts;
  children: ReactNode;
}) {
  return <Context.Provider value={ports}>{children}</Context.Provider>;
}

export function useConnectorsPorts(): ConnectorsUiPorts {
  return useContext(Context);
}
