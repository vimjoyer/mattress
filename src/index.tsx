import { render } from "solid-js/web";
import "@fontsource-variable/ubuntu-sans";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";
import "./themes";
import { App } from "./App";

render(() => <App />, document.getElementById("root")!);
