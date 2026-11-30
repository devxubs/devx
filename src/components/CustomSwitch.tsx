import { alpha, styled } from "@mui/material/styles";
import Switch from "@mui/material/Switch";

// Premium compact switch — the app's shared toggle (appearance
// drawer, product/inventory forms, warehouses, product
// settings). One consistent size everywhere: a 36×20 track
// with a 16px thumb. ON is the brand primary in both themes;
// OFF is a theme-aware neutral grey, so the state reads
// clearly in light and dark mode. The thumb glides on a
// 200ms expo-out curve, stretches slightly while pressed,
// and keyboard focus gets a soft primary ring. Disabled
// state is left to MUI's own faded track/thumb treatment.
const AntSwitch = styled(Switch)(({ theme }) => ({
  width: 36,
  height: 20,
  padding: 0,
  display: "flex",
  flexShrink: 0,
  "& .MuiSwitch-switchBase": {
    padding: 2,
    transition: "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
    "&.Mui-checked": {
      transform: "translateX(16px)",
      color: "#fff",
      "& + .MuiSwitch-track": {
        opacity: 1,
        backgroundColor: theme.palette.primary.main,
      },
    },
    "&.Mui-focusVisible .MuiSwitch-thumb": {
      boxShadow: `0 0 0 6px ${alpha(theme.palette.primary.main, 0.24)}, 0 2px 4px 0 rgb(0 35 11 / 20%)`,
    },
  },
  "& .MuiSwitch-thumb": {
    boxShadow: "0 2px 4px 0 rgb(0 35 11 / 20%)",
    width: 16,
    height: 16,
    borderRadius: "50%",
    backgroundColor: "#ffffff",
    transition: "width 160ms cubic-bezier(0.22, 1, 0.36, 1)",
  },
  "& .MuiSwitch-track": {
    borderRadius: 10,
    opacity: 1,
    backgroundColor:
      theme.palette.mode === "dark"
        ? "rgba(255,255,255,0.28)"
        : "rgba(0,0,0,0.28)",
    boxSizing: "border-box",
    transition: "background-color 200ms ease",
  },
  // Hover: deepen the track (primary darkens when ON); the
  // default MUI hover halo around the thumb is suppressed so
  // the compact track stays clean.
  "&:hover": {
    "& .MuiSwitch-switchBase": {
      backgroundColor: "transparent",
    },
    "& .MuiSwitch-track": {
      backgroundColor:
        theme.palette.mode === "dark"
          ? "rgba(255,255,255,0.38)"
          : "rgba(0,0,0,0.38)",
    },
    "& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track": {
      backgroundColor: theme.palette.primary.dark,
    },
  },
  // Pressed: the thumb stretches 2px toward the travel
  // direction, like a native toggle.
  "&:active": {
    "& .MuiSwitch-thumb": {
      width: 18,
    },
    "& .MuiSwitch-switchBase.Mui-checked": {
      transform: "translateX(14px)",
    },
  },
}));

export default AntSwitch;
