# Carpentry Sheet to Excel

The app extracts measurements from uploaded images or PDFs, lets users verify
them, and exports an Excel workbook.

## Deploy to Render

This repository includes a Render Blueprint and Dockerfile for a single web
service. The service hosts both the frontend and API and protects the app with
HTTP Basic Authentication.

1. Push this repository to a GitHub account you control.
2. In Render, create a **Blueprint** and connect the repository containing
   `render.yaml`.
3. Provide `GEMINI_API_KEY`, an `APP_USERNAME` without a colon, and a strong
   unique `APP_PASSWORD` when prompted. Keep the app credentials private and
   share them with the client securely.
4. Deploy the Blueprint. Once healthy, open the service URL and sign in when
   prompted by the browser.

The Blueprint uses Render's free web service plan for testing. Free services
sleep after 15 minutes without traffic and may take about a minute to wake.
Their filesystem is temporary, so the SQLite database and saved records can be
lost when the service sleeps, restarts, or redeploys. Do not use this setup for
real client data; use a paid service with persistent storage for production.
Uploaded documents are sent to Gemini for extraction.

## Run locally

1. Create `backend/.env` from `backend/.env.example` and set `GEMINI_API_KEY`.
2. In `backend`, install requirements and start the API:
   ```powershell
   python -m pip install -r requirements.txt
   python -m uvicorn main:app --reload
   ```
3. In `frontend`, install dependencies and start Vite:
   ```powershell
   npm ci
   npm run dev
   ```
   Open `http://localhost:5173`. Vite proxies API requests to the local backend.
