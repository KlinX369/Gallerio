const { AlbumComment } = require("../models");
const { removeStoredFile } = require("../config/storage");

async function deleteAlbumComments(filter) {
  const comments = await AlbumComment.find(filter).select("+audioKey").lean();
  const result = await AlbumComment.deleteMany(filter);
  for (const comment of comments) {
    if (comment.audioKey) await removeStoredFile(comment.audioKey);
  }
  return result;
}

module.exports = { deleteAlbumComments };
