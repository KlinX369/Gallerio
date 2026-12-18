const crypto = require("crypto");
const { CircleDailyPrompt } = require("../models");

const promptTexts = [
  "What small moment from today would you like to remember?",
  "Which place always makes you feel at home?",
  "What is something kind someone did for you recently?",
  "Which family tradition would you love to pass on?",
  "What song brings back a favorite memory?",
  "What is one thing you are grateful for this week?",
  "Which ordinary part of your day felt special?",
  "What meal reminds you of someone you love?",
  "What is something new you would like to try together?",
  "Which photograph in your library tells a story you love?",
  "What made you laugh recently?",
  "What is a place you hope to visit again?",
  "Which object in your home has a meaningful story?",
  "What is something you learned from someone in this circle?",
  "What would a perfect slow weekend look like for you?",
  "Which season holds your favorite memories?",
  "What is one thing you appreciate about your family?",
  "What is a little win you had today?",
  "Which childhood game do you still remember fondly?",
  "What would you like to celebrate this month?",
  "What view or scenery helps you pause and breathe?",
  "What is a skill you would enjoy learning together?",
  "Which memory makes you feel proud?",
  "What is a thoughtful gesture you remember receiving?",
  "What do you hope to make more time for?",
  "Which day from the past year would you happily relive?",
  "What is something you enjoy sharing with this circle?",
  "What is your favorite way to spend time outdoors?",
  "Which story from your family deserves to be written down?",
  "What is one simple thing that made today better?"
];

function localDateFor(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getPromptIndex(circleId, localDate) {
  const digest = crypto.createHash("sha256").update(`${circleId}:${localDate}`).digest();
  return digest.readUInt32BE(0) % promptTexts.length;
}

async function getOrCreateCircleDailyPrompt(circle, date = new Date()) {
  const localDate = localDateFor(circle.timeZone, date);
  const filter = { circleId: circle._id, localDate };
  const existing = await CircleDailyPrompt.findOne(filter);
  if (existing) return existing;

  const promptIndex = getPromptIndex(circle._id, localDate);
  try {
    return await CircleDailyPrompt.create({
      ...filter,
      promptIndex,
      text: promptTexts[promptIndex]
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const createdByConcurrentRequest = await CircleDailyPrompt.findOne(filter);
    if (!createdByConcurrentRequest) throw error;
    return createdByConcurrentRequest;
  }
}

module.exports = { getOrCreateCircleDailyPrompt, localDateFor, promptTexts };
