// Ce îi arată meniul adminului pentru fiecare problemă de disc. Fără importuri
// de server.

import type { DiskIssue } from "./disk-health";

export type DiskAction = "mount-ssd" | "mount-hdd" | "restart-plex" | "reboot";

export interface DiskStep {
  title: string;
  text: string;
  commands?: string;
  actions: DiskAction[];
}

const SSD_DEVICE = "/dev/disk/by-uuid/4b4bdc57-7330-4373-bc30-a4cdffe282cf";
const SSD_SMART = "/dev/disk/by-id/nvme-XPG_GAMMIX_S70_BLADE_2P2929A4H5HE";
const HDD_SMART = "/dev/disk/by-id/wwn-0x50014ee211be11fd";

// `present`: discul se vede în sistem, chiar dacă nu e montat.
export function diskStep(issue: DiskIssue, present: boolean): DiskStep {
  const ssd = issue.mount === "/media/ssd2tb";
  if (issue.kind === "recovering")
    return { title: "Montare în curs", text: "Așteaptă să se termine.", actions: [] };
  if (issue.kind === "plex")
    return {
      title: "Repornește Plex",
      text: "Discul e montat, dar Plex încă vede folderul gol.",
      commands: "docker restart plex",
      actions: ["restart-plex"],
    };
  if (issue.mount === "/")
    return {
      title: "Discul de sistem",
      text: "Repornește serverul. Dacă problema revine, discul trebuie verificat sau înlocuit.",
      commands: "sudo reboot",
      actions: ["reboot"],
    };
  if (issue.kind === "smart")
    return {
      title: "Disc defect",
      text: "Nu mai scrie pe el, copiază ce e important pe alt disc și înlocuiește-l.",
      commands: `sudo smartctl -a ${ssd ? SSD_SMART : HDD_SMART}`,
      actions: [],
    };
  if (issue.kind === "readonly" && ssd)
    return {
      title: "Verifică sistemul de fișiere",
      text: "Doar din terminal: e2fsck poate modifica date și te întreabă înainte. Dacă demontarea dă eroare, oprește-te acolo.",
      commands: [
        "sudo systemctl stop qbittorrent-nox && docker stop plex",
        "findmnt /media/ssd2tb && sudo umount /media/ssd2tb",
        `sudo e2fsck -f ${SSD_DEVICE}`,
        "sudo mount /media/ssd2tb",
        "findmnt /media/ssd2tb && sudo systemctl start qbittorrent-nox && docker start plex",
      ].join("\n"),
      actions: ["reboot"],
    };
  if (!ssd)
    return present && issue.kind === "missing"
      ? {
          title: "Montează HDD-ul extern",
          text: "Discul se vede în sistem. După montare se repornesc Plex și Immich.",
          commands: "sudo mount /media/hddextern\ndocker restart plex immich_server",
          actions: ["mount-hdd"],
        }
      : {
          title: "HDD-ul extern nu răspunde",
          text: "Verifică întâi cablul și hubul USB. Dacă tot nu merge, verifică-l pe un Windows cu chkdsk X: /f.",
          commands:
            "sudo systemctl restart media-hddextern.automount; ls /media/hddextern\ndocker restart plex immich_server",
          actions: ["reboot"],
        };
  return present && issue.kind === "missing"
    ? {
        title: "Montează SSD-ul",
        text: "Discul se vede în sistem. După montare se repornește Plex. Dacă montarea eșuează, vezi erorile de mai jos și rulează e2fsck din terminal.",
        commands: `sudo mount /media/ssd2tb && docker restart plex\n# dacă dă eroare, cu discul nemontat:\nsudo e2fsck -f ${SSD_DEVICE}`,
        actions: ["mount-ssd"],
      }
    : {
        title: "SSD-ul nu e detectat",
        text: "Dacă ești lângă server: oprește-l, scoate-l din priză 30 de secunde și pornește-l. Dacă ești plecat, doar repornește-l.",
        commands:
          "sudo shutdown -h now   # doar dacă ești lângă el\nsudo reboot            # de la distanță",
        actions: ["reboot"],
      };
}
