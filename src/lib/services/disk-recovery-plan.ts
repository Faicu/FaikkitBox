// Ce îi arată meniul adminului pentru fiecare problemă de disc. Fără importuri
// de server.

import type { DiskIssue } from "./disk-health";

export type DiskAction = "mount-ssd" | "mount-hdd" | "restart-plex" | "reboot";

export interface DiskStep {
  title: string;
  text: string;
  // Fiecare se copiază separat: lipite la un loc, ar opri serverul sau ar
  // răspunde la întrebările lui e2fsck.
  commands?: Array<{ note?: string; command: string }>;
  actions: DiskAction[];
}

const SSD_DEVICE = "/dev/disk/by-uuid/4b4bdc57-7330-4373-bc30-a4cdffe282cf";
const SSD_SMART = "/dev/disk/by-id/nvme-XPG_GAMMIX_S70_BLADE_2P2929A4H5HE";
const HDD_SMART = "/dev/disk/by-id/wwn-0x50014ee211be11fd";

const UNBLOCK_NOTE = "Blocarea se ridică singură după ce Plex vede discul.";
const E2FSCK = { note: "doar cu discul nemontat", command: `sudo e2fsck -f ${SSD_DEVICE}` };

// `present`: discul se vede în sistem, chiar dacă nu e montat.
export function diskStep(issue: DiskIssue, present: boolean): DiskStep {
  const ssd = issue.mount === "/media/ssd2tb";
  if (issue.kind === "recovering")
    return { title: "Montare în curs", text: "Așteaptă să se termine.", actions: [] };
  if (issue.kind === "plex")
    return {
      title: "Repornește Plex",
      text: `Discul e montat, dar Plex încă vede folderul gol. ${UNBLOCK_NOTE}`,
      actions: ["restart-plex"],
    };
  if (issue.mount === "/")
    return {
      title: "Discul de sistem",
      text: "Repornește serverul. Dacă problema revine, discul trebuie verificat sau înlocuit.",
      commands: [{ command: "sudo reboot" }],
      actions: ["reboot"],
    };
  if (issue.kind === "smart")
    return {
      title: "Disc defect",
      text: "Nu mai scrie pe el, copiază ce e important pe alt disc și înlocuiește-l.",
      commands: [{ command: `sudo smartctl -a ${ssd ? SSD_SMART : HDD_SMART}` }],
      actions: [],
    };
  if (issue.kind === "readonly" && ssd)
    return {
      title: "Verifică sistemul de fișiere",
      text: "Doar din terminal, pe rând: e2fsck poate modifica date și te întreabă înainte. Dacă demontarea dă eroare, oprește-te acolo. Dacă montarea de la 4 eșuează, lasă Plex oprit și nu reporni.",
      commands: [
        { note: "1", command: "sudo systemctl stop qbittorrent-nox && sudo docker stop plex" },
        { note: "2", command: "sudo umount /media/ssd2tb" },
        { note: "3, doar dacă 2 a reușit", command: E2FSCK.command },
        // Plex are `unless-stopped`: oprit de noi, nu pornește singur la reboot.
        { note: "4", command: "sudo mount /media/ssd2tb && sudo docker start plex" },
        { note: "5", command: "sudo reboot" },
      ],
      actions: ["reboot"],
    };
  if (!ssd)
    return present && issue.kind === "missing"
      ? {
          title: "Montează HDD-ul extern",
          text: `Discul se vede în sistem. După montare se repornesc Plex și Immich. ${UNBLOCK_NOTE}`,
          commands: [
            {
              note: "din terminal",
              command: "sudo mount /media/hddextern && sudo docker restart plex immich_server",
            },
          ],
          actions: ["mount-hdd"],
        }
      : {
          title: "HDD-ul extern are probleme",
          text: "Verifică întâi cablul și hubul USB, apoi repornește serverul. Dacă tot nu merge, verifică-l pe un Windows cu chkdsk X: /f.",
          commands: [{ command: "sudo reboot" }],
          actions: ["reboot"],
        };
  return present && issue.kind === "missing"
    ? {
        title: "Montează SSD-ul",
        text: `Discul se vede în sistem. După montare se repornește Plex. Dacă montarea eșuează, vezi erorile de mai jos și rulează e2fsck din terminal. ${UNBLOCK_NOTE}`,
        commands: [
          { note: "din terminal", command: "sudo mount /media/ssd2tb && sudo docker restart plex" },
          E2FSCK,
        ],
        actions: ["mount-ssd"],
      }
    : {
        title: issue.kind === "gone" ? "SSD-ul nu mai răspunde" : "SSD-ul nu e detectat",
        text: "Dacă ești lângă server: oprește-l, scoate-l din priză 30 de secunde și pornește-l. Dacă ești plecat, doar repornește-l.",
        commands: [
          { note: "doar dacă ești lângă server", command: "sudo shutdown -h now" },
          { note: "de la distanță", command: "sudo reboot" },
        ],
        actions: ["reboot"],
      };
}
