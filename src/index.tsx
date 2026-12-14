import React from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline } from "@mui/material";
import {
  FirebaseAppProvider,
  AuthProvider,
  FirestoreProvider,
  StorageProvider,
} from "reactfire";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { AppProvider, ColorModeProvider, UIContextProvider } from "./context";
import { AppRouter } from "./app/router";
import { app } from "./app/firebaseConfig";

const root = createRoot(document.getElementById("root")!);

const Root: React.FC = ({ children }) => {
  const auth = getAuth();
  const firestore = getFirestore();
  const storage = getStorage();

  return (
    <AuthProvider sdk={auth}>
      <FirestoreProvider sdk={firestore}>
        <StorageProvider sdk={storage}>
          <ColorModeProvider>
            <CssBaseline />
            {children}
          </ColorModeProvider>
        </StorageProvider>
      </FirestoreProvider>
    </AuthProvider>
  );
};

root.render(
  <React.StrictMode>
    <UIContextProvider>
      <AppProvider>
        <FirebaseAppProvider firebaseApp={app}>
          <Root>
            <AppRouter />
          </Root>
        </FirebaseAppProvider>
      </AppProvider>
    </UIContextProvider>
  </React.StrictMode>
);
