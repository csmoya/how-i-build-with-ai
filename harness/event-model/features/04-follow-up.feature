# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Follow up

  Rule: Follow up what ran out
    # STALL-1: The chat picks up the agent's overdue ones · Overdue loose ends that are the agent's: not measured in a public repository yet → 0
    # BURY-1: Close lists only what this chat leaves the person · Lines about other chats' items after a close: every open item of the person → one line that counts them

    @golden @approved
    Scenario: follow.names-wait
      Given An overdue item
      When It is followed up
      Then It needs a day after its current date and what it still waits on, and keeps its id

    @golden @approved
    Scenario: done.needs-how
      Given An item on record
      When It is closed as done without saying how
      Then It is refused
