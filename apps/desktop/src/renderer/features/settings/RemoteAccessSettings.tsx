import { ChannelsSettingsPage } from "@pibot/channels/ui";
import { RemoteSettingsPage } from "@pibot/remote/ui";
import { useT } from "@pibot/renderer-kit";
import { SegmentedControl } from "@pibot/ui";
import { useEffect, useState } from "react";
import styles from "./remote-access.module.css";

/** Remote access settings: Phones & computers (paired devices) | Messaging apps. */
export function RemoteAccessSettings({
  initialTab = "devices",
}: {
  initialTab?: "devices" | "messaging";
}) {
  const t = useT();
  const [tab, setTab] = useState<"devices" | "messaging">(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  return (
    <div>
      <SegmentedControl
        className={styles.tabs}
        label={t("settings.remote")}
        value={tab}
        options={[
          { value: "devices", label: t("channels.tab.devices") },
          { value: "messaging", label: t("channels.tab.messaging") },
        ]}
        onValueChange={setTab}
      />
      {tab === "devices" ? <RemoteSettingsPage /> : <ChannelsSettingsPage />}
    </div>
  );
}
