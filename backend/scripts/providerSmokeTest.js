require("dotenv").config();
const { hydrateSecretFiles } = require("../src/config/runtimeSecrets");
hydrateSecretFiles();
const { sendEmail, verifyEmailDelivery } = require("../utils/sendEmail");

const recipient = process.argv[2];

async function main() {
  await verifyEmailDelivery();
  if (!recipient) {
    console.log("Email provider configuration verified (no test message sent).");
    return;
  }
  await sendEmail({
    to: recipient,
    subject: "Gallerio provider smoke test",
    text: "Gallerio email provider smoke test delivered successfully."
  });
  console.log(`Test email sent to ${recipient}.`);
}

main().catch(error => {
  console.error("Provider smoke test failed:", error.message);
  process.exit(1);
});
