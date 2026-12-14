import { initializeApp } from "firebase/app";

const firebaseConfig = {
  apiKey: process.env.REACT_APP_API_KEY,
  authDomain: "paper-battleships.firebaseapp.com",
  databaseURL: "https://paper-battleships-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "paper-battleships",
  storageBucket: "paper-battleships.appspot.com",
  messagingSenderId: "25715122652",
  appId: "1:25715122652:web:c226d0c04af17f3ac9ef19",
  measurementId: "G-R0E96WC4SD"
};

export const app = initializeApp(firebaseConfig);
