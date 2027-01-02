# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Close a chat

  Rule: Say what is left
    # BURY-1: Close lists only what this chat leaves the person · Lines about other chats' items after a close: every open item of the person → one line that counts them

    @golden @approved
    Scenario: close.asked
      Given A chat whose turn changed files
      When The turn ends
      Then It is asked to say what is left, and until it answers it shows as unclosed

    @golden @approved
    Scenario: close.nothing-checked
      Given Work in no commit
      When The chat says nothing is left
      Then It is refused and told what Git still shows

    @golden @approved
    Scenario: close.only-this-chat
      Given A person with an older open item and a chat that leaves them one
      When The chat closes
      Then It lists only the one it leaves and counts the older one

  Rule: Keep the model with the code
    # DRIFT-1: The hook reads the product's event model at the start and at the close · Commits that change behaviour in this repository with no model change and no reason given: 2 of 2 → 0
    Only the product's code counts: learning.code minus learning.outside, as ohc learn reads it; tests, docs and the harness do not. The hook can only ask: the reason the chat gives is its answer, not a record.

    @golden @approved
    Scenario: close.model-asked
      Given A chat that changed the product's code and not its event model
      When The turn ends
      Then It is asked to update the model or to say why the behaviour did not change

    @golden @approved
    Scenario: close.model-quiet
      Given A chat that changed only tests and docs
      When The turn ends
      Then Nothing is asked about the model
