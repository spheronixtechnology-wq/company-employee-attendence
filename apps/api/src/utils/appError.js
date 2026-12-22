/**
 * A problem the person asking can fix: wrong input, a rule of the company, something already done.
 * Its message is shown to them as it is. Anything else that goes wrong is a fault on our side:
 * middleware/errorHandler.js logs it and answers with a general message, because the details
 * (database hosts, file paths, field names) are of no use to the person and can help an attacker.
 *
 *   throw new AppError(400, 'A leave cannot end before it starts.');
 *   ...
 *   } catch (err) { return next(err); }
 */
class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

module.exports = { AppError };
